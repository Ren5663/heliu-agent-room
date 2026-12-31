// Generate an offline Xcode project with no SDK vendoring or third-party package resolution on the Mac.
import {artwork} from './art.mjs'
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync,readdirSync,copyFileSync,chmodSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {zipSync} from 'fflate'
const version=JSON.parse(readFileSync('package.json','utf8')).version
artwork()
mkdirSync('dist/clients',{recursive:true})
const tmp=mkdtempSync('.tmp/ios-')
const project='Heliu.xcodeproj'
const files={}
const add=(name,data,exec=false)=>{
  const b=typeof data==='string'?Buffer.from(data):data
  files['Heliu-iOS/'+name]=[b,{os:3,attrs:((exec?0o100755:0o100644)<<16)>>>0,mtime:new Date('2025-01-01T00:00:00Z')}]
}
try{
  execFileSync(process.execPath,['scripts/client-profile.mjs',tmp])
  const swift=readdirSync('clients/ios/Heliu').filter(f=>f.endsWith('.swift')).sort()
  for(const f of swift)add('Heliu/'+f,readFileSync('clients/ios/Heliu/'+f))
  for(const f of ['README.md','Info.plist','build-simulator.sh'])add(f,readFileSync('clients/ios/'+f),f.endsWith('.sh'))
  add('Heliu/Profile.swift',readFileSync(join(tmp,'Profile.swift')))
  swift.push('Profile.swift')
  for(const f of ['index.html','app.js','app.css','icon.svg'])add('Web/'+f,readFileSync('dist/web/'+f))
  add('NOTICE.txt',readFileSync('dist/web-NOTICE.txt'))
  const info={author:'xcode',version:1}
  add('Assets.xcassets/Contents.json',JSON.stringify({info}))
  add('Assets.xcassets/AppIcon.appiconset/Contents.json',JSON.stringify({info,images:[{idiom:'universal',size:'1024x1024',platform:'ios',filename:'AppIcon.png'}]}))
  const icon=readFileSync('.tmp/icons/ios.png')
  if(icon[25]!==2||icon.readUInt32BE(16)!==1024||icon.readUInt32BE(20)!==1024)throw new Error('iOS icon must be opaque 1024×1024')
  add('Assets.xcassets/AppIcon.appiconset/AppIcon.png',icon)
  const obj=[]
  const hex=n=>n.toString(16).toUpperCase().padStart(24,'A')
  let serial=0
  const make=(type,value,id=hex(++serial))=>{
    obj.push('    '+id+' = { isa = '+type+'; '+value+' };')
    return id
  }
  const list=values=>'('+values.join(', ')+', )'
  const refs=[],sources=[],resources=[]
  function file(name,type,to){
    const ref=make('PBXFileReference',`lastKnownFileType = ${type}; path = "${name}"; sourceTree = "<group>";`)
    refs.push(ref)
    if(to)to.push(make('PBXBuildFile','fileRef = '+ref+';'))
  }
  for(const f of swift)file('Heliu/'+f,'sourcecode.swift',sources)
  for(const locale of ['en','zh-Hans']){
    const folder=locale+'.lproj'
    const strings=folder+'/InfoPlist.strings'
    add(strings,readFileSync('clients/ios/'+strings))
    file(folder,'folder',resources)
  }
  file('Web','folder',resources)
  file('NOTICE.txt','text',resources)
  file('Assets.xcassets','folder.assetcatalog',resources)
  file('Info.plist','text.plist.xml')
  const app=make('PBXFileReference','explicitFileType = wrapper.application; includeInIndex = 0; path = Heliu.app; sourceTree = BUILT_PRODUCTS_DIR;')
  const products=make('PBXGroup','children = ('+app+', ); name = Products; sourceTree = "<group>";')
  const group=make('PBXGroup','children = '+list([...refs,products])+'; sourceTree = "<group>";')
  const phase=(name,values)=>make('PBX'+name+'BuildPhase','buildActionMask = 2147483647; files = '+(values.length?list(values):'()')+'; runOnlyForDeploymentPostprocessing = 0;')
  const phases=[phase('Sources',sources),phase('Frameworks',[]),phase('Resources',resources)]
  const configs=target=>{
    const values=['Debug','Release'].map(name=>{
      const debug=name==='Debug'
      const settings=target?`
        ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon;
        CODE_SIGN_STYLE = Automatic;
        CURRENT_PROJECT_VERSION = 20300;
        MARKETING_VERSION = ${version};
        PRODUCT_BUNDLE_IDENTIFIER = dev.heliu.room;
        PRODUCT_NAME = Heliu;
        GENERATE_INFOPLIST_FILE = NO;
        INFOPLIST_FILE = Info.plist;
        TARGETED_DEVICE_FAMILY = "1,2";
        SUPPORTS_MACCATALYST = NO;
        SUPPORTED_PLATFORMS = "iphoneos iphonesimulator";
        LD_RUNPATH_SEARCH_PATHS = ("$(inherited)", "@executable_path/Frameworks",);
        SWIFT_VERSION = 5.0;`:`
        ALWAYS_SEARCH_USER_PATHS = NO;
        CLANG_ENABLE_MODULES = YES;
        CLANG_ENABLE_OBJC_ARC = YES;
        IPHONEOS_DEPLOYMENT_TARGET = 16.0;
        SDKROOT = iphoneos;
        DEBUG_INFORMATION_FORMAT = "${debug?'dwarf':'dwarf-with-dsym'}";
        SWIFT_OPTIMIZATION_LEVEL = "${debug?'-Onone':'-O'}";
        ${debug?'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "DEBUG $(inherited)";':'SWIFT_COMPILATION_MODE = wholemodule; VALIDATE_PRODUCT = YES;'}`
      return make('XCBuildConfiguration','name = '+name+'; buildSettings = {'+settings+'\n    };')
    })
    return make('XCConfigurationList','buildConfigurations = '+list(values)+'; defaultConfigurationIsVisible = 0; defaultConfigurationName = Release;')
  }
  const target=make('PBXNativeTarget',`buildConfigurationList = ${configs(true)}; buildPhases = ${list(phases)}; buildRules = (); dependencies = (); name = Heliu; productName = Heliu; productReference = ${app}; productType = "com.apple.product-type.application";`)
  const root=make('PBXProject',`attributes = { LastSwiftUpdateCheck = 1600; LastUpgradeCheck = 1600; TargetAttributes = { ${target} = { CreatedOnToolsVersion = 16.0; }; }; };
    buildConfigurationList = ${configs(false)}; compatibilityVersion = "Xcode 14.0"; developmentRegion = "zh-Hans"; knownRegions = ("zh-Hans",en,Base,);
    mainGroup = ${group}; productRefGroup = ${products}; projectDirPath = ""; projectRoot = ""; targets = (${target},);`)
  add(project+'/project.pbxproj',`// !$*UTF8*$!
{
  archiveVersion = 1;
  classes = {};
  objectVersion = 56;
  objects = {
${obj.join('\n')}
  };
  rootObject = ${root};
}
`)
  const ref=`<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${target}" BuildableName="Heliu.app" BlueprintName="Heliu" ReferencedContainer="container:Heliu.xcodeproj"/>`
  add(project+'/xcshareddata/xcschemes/Heliu.xcscheme',`<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="1600" version="1.7">
  <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES"><BuildActionEntries>
    <BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">${ref}</BuildActionEntry>
  </BuildActionEntries></BuildAction>
  <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="YES"><Testables/></TestAction>
  <LaunchAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle="0" useCustomWorkingDirectory="NO" ignoresPersistentStateOnLaunch="NO" debugDocumentVersioning="YES" debugServiceExtension="internal" allowLocationSimulation="YES"><BuildableProductRunnable runnableDebuggingMode="0">${ref}</BuildableProductRunnable></LaunchAction>
  <ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES"><BuildableProductRunnable runnableDebuggingMode="0">${ref}</BuildableProductRunnable></ProfileAction>
  <AnalyzeAction buildConfiguration="Debug"/>
  <ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES"/>
</Scheme>
`)
  writeFileSync('dist/clients/Heliu-iOS-Xcode.zip',zipSync(files,{level:7}))
  console.log('iOS Xcode project · '+swift.length+' Swift files')
}finally{rmSync(tmp,{recursive:true,force:true})}
