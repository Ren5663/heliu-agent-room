# Linux WebKit WPE smoke test. Load the unmodified iOS project assets via
# heliu-ios://app with the same CSP, GObject URL handler and a with-reply port.
from ctypes import CDLL,c_void_p as P,c_char_p as S,c_long as L,c_int as I,CFUNCTYPE
from pathlib import Path
from zipfile import ZipFile
import json,re,sys

if sys.platform!='linux' or not __debug__:
    sys.exit('Run this optional check with regular Python 3 on Linux and WPE WebKit 2.0.')

lib=CDLL('libWPEWebKit-2.0.so.1')
def f(name,out,*args):
    v=getattr(lib,name)
    v.argtypes=args
    v.restype=out
    return v
display=f('wpe_display_headless_new',P)()
connected=display and f('wpe_display_connect',I,P,P)(display,None)
assert connected
obj=f('g_object_new',P,L,S,P,P)(f('webkit_web_view_get_type',L)(),b'display',display,None)
assert obj
ctx=f('webkit_web_view_get_context',P,P)(obj)
manager=f('webkit_web_view_get_user_content_manager',P,P)(obj)
base='heliu-ios://app/'
mime={'index.html':'text/html; charset=utf-8','app.js':'text/javascript; charset=utf-8','app.css':'text/css; charset=utf-8','icon.svg':'image/svg+xml'}
with ZipFile('dist/clients/Heliu-iOS-Xcode.zip') as z:
    resources={base+n:z.read('Heliu-iOS/Web/'+n) for n in mime}
    profile=z.read('Heliu-iOS/Heliu/Profile.swift').decode()
    csp=json.loads(re.search(r'static let CSP = (".*")',profile).group(1))
# resources keeps the bytes backing each GMemoryInputStream alive until exit.
loop=f('g_main_loop_new',P,P,I)(None,0)
quit=f('g_main_loop_quit',None,P)
events=[]
loads=[]
errors=[]
@CFUNCTYPE(None,P,P)
def serve(req,_):
    try:
        ref=f('webkit_uri_scheme_request_get_uri',S,P)(req).decode()
        assert ref in resources
        name=ref[len(base):]
        assert f('webkit_uri_scheme_request_get_http_method',S,P)(req)==b'GET'
        data=resources[ref]
        source=f('g_memory_input_stream_new_from_data',P,S,L,P)(data,len(data),None)
        res=f('webkit_uri_scheme_response_new',P,P,L)(source,len(data))
        f('webkit_uri_scheme_response_set_status',None,P,I,S)(res,200,b'OK')
        f('webkit_uri_scheme_response_set_content_type',None,P,S)(res,mime[name].encode())
        h=f('soup_message_headers_new',P,I)(1)
        for k,v in {'Content-Type':mime[name],'Content-Security-Policy':csp,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}.items():
            f('soup_message_headers_append',None,P,S,S)(h,k.encode(),v.encode())
        f('webkit_uri_scheme_response_set_http_headers',None,P,P)(res,h)
        f('webkit_uri_scheme_request_finish_with_response',None,P,P)(req,res)
        loads.append(name)
    except Exception as e:
        errors.append(str(e));quit(loop)
text=f('jsc_value_to_string',S,P)
@CFUNCTYPE(I,P,P,P,P)
def port(_,value,reply,userdata):
    try:
        v=json.loads(text(value).decode())
        assert v['lang']=='en'
        events.append(v['path'])
        assert v['path']=='local/hosts'
        hello=dict(platform='iOS',hosts=[],active='',scope='test',vault=True)
        data=json.dumps(dict(id=v['id'],status=200,text=json.dumps(hello)))
        val=f('jsc_value_new_from_json',P,P,S)(f('jsc_value_get_context',P,P)(value),data.encode())
        f('webkit_script_message_reply_return_value',None,P,P)(reply,val)
    except Exception as e:
        errors.append(str(e));quit(loop)
    return 1
f('webkit_web_context_register_uri_scheme',None,P,S,P,P,P)(ctx,b'heliu-ios',serve,None,None)
signal_id=f('g_signal_connect_data',L,P,S,P,P,P,I)(manager,b'script-message-with-reply-received::heliu',port,None,None,0)
registered=f('webkit_user_content_manager_register_script_message_handler_with_reply',I,P,S,P)(manager,b'heliu',None)
assert signal_id and registered
display_calls=[]
@CFUNCTYPE(I,P,P,P,P)
def appearance(_,value,reply,userdata):
    try:
        display_calls.append(text(value).decode())
        assert display_calls==['read']
        prefs=json.dumps(dict(language='en',art='hills',theme='dark'))
        answer=f('jsc_value_new_from_json',P,P,S)(f('jsc_value_get_context',P,P)(value),prefs.encode())
        f('webkit_script_message_reply_return_value',None,P,P)(reply,answer)
    except Exception as e:
        errors.append(str(e));quit(loop)
    return 1
signal=f('g_signal_connect_data',L,P,S,P,P,P,I)(manager,b'script-message-with-reply-received::heliuDisplay',appearance,None,None,0)
port_ready=f('webkit_user_content_manager_register_script_message_handler_with_reply',I,P,S,P)(manager,b'heliuDisplay',None)
assert signal and port_ready
result=[]
@CFUNCTYPE(None,P,P,P)
def evaluated(view,ans,_):
    val=f('webkit_web_view_evaluate_javascript_finish',P,P,P,P)(view,ans,None)
    if val:result.append(text(val).decode())
    quit(loop)
@CFUNCTYPE(I,P)
def inspect(_):
    js=b"JSON.stringify([location.protocol,location.hostname,typeof crypto.getRandomValues,document.body.innerText,document.styleSheets.length,document.documentElement.lang,document.documentElement.dataset.art,document.documentElement.dataset.theme])"
    f('webkit_web_view_evaluate_javascript',None,P,S,L,P,P,P,P,P)(obj,js,-1,None,None,None,evaluated,None)
    return 0
f('webkit_web_view_load_uri',None,P,S)(obj,(base+'index.html').encode())
f('g_timeout_add',I,I,P,P)(5000,inspect,None)
@CFUNCTYPE(I,P)
def expire(_):
    errors.append('No result from WebKit')
    quit(loop)
    return 0
f('g_timeout_add',I,I,P,P)(15000,expire,None)
f('g_main_loop_run',None,P)(loop)
print('Loaded assets:',loads,'Bridge calls:',events,'Errors:',errors,flush=True)
assert not errors and result
scheme,hostname,method,body,css,lang,art,mode=json.loads(result[0])
print(scheme,hostname,method,css,body[:120])
assert {'index.html','app.js','app.css'}<=set(loads)
assert events==['local/hosts']
assert display_calls==['read'] and (lang,art,mode)==('en-US','hills','dark')
assert 'Scan code' in body and 'Pair and connect' in body and 'Run on this computer' not in body
assert scheme=='heliu-ios:' and hostname=='app' and method=='function' and css>0
print('Verified unmodified iOS assets, custom URL scheme, CSP and WebKit native script bridge with reply.')
