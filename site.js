'use strict';
const find = selector => document.querySelector(selector);
const all = selector => Array.from(document.querySelectorAll(selector));

const menu = find('#open-nav');
const nav = find('#main-nav');
function setOpen(value) {
  nav.classList.toggle('visible', value);
  menu.setAttribute('aria-expanded', String(value));
  menu.querySelector('use').setAttribute('href', value ? '#close' : '#menu');
}
menu.addEventListener('click', () => setOpen(menu.getAttribute('aria-expanded') === 'false'));
document.addEventListener('click', event => {
  if (!menu.contains(event.target)) setOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('visible')) {
    setOpen(false);
    menu.focus();
  }
});
document.addEventListener('focusin', event => {
  if (nav.classList.contains('visible') && !find('header').contains(event.target)) setOpen(false);
});

const tour = [
  ["studio-desktop", "studio-mobile", "电脑端工作台与当前协作室的工具", "手机端工作台", "离开一会儿，先看进展简报。有疑问可以找回群聊原文，或打开验收清单，按要求逐项查看证据。"],
  ["desktop", "mobile-board", "任务看板与交付进度", "任务看板", "查看负责人、依赖关系和复核结果。进度按里程碑估算，剩余时间随任务变化。"],
  ["discussion", "mobile-chat", "协作群聊与消息记录", "协作群聊与交接", "跟进 Leader 的派工和成员的交接。随时追问、给建议，或者补充一条必须满足的新要求。"],
  ["tour-desktop", "tour-phone", "电脑端主 Bot 对话和协作室入口", "手机端主 Bot 汇报和交付文件", "发一条需求。主 Bot 安排会话、指定 Leader，完成后把交付说明和文件带回对话。"],
  ["member-settings", "phone-team", "设置成员模型和思考强度", "成员与团队设置", "每间协作室支持 2–6 个会话，同一个 CLI 也能组队。为每位成员指定模型、思考强度和擅长的工作。"],
  ["studio-local", "studio-decision", "查看成员提问并回复", "确认计划或稍后提醒", "先看哪些步骤受到影响，再答复成员。如果只有一张任务卡需要确认，和它无关的工作可以继续。"],
  ["diff", "studio-annotations", "对照交付文件和版本差异", "合并文档、图片与 PDF 批注", "标出要改的代码行、截图区域或 PDF 页码，合并成一次修改请求。作为批注依据的图片和 PDF 原件留在本机。"],
  ["studio-comparison-full", "studio-comparison", "在同一基线上比较两份旅行手册", "手机端对照方案和未验证项", "让不同小组从同一份资料出发。对照复核、测试和回合用量，选一份满意的方案继续。"],
  ["update-windows", "update-android", "Windows 版本与更新面板", "Android 版本与更新面板", "打开「版本与更新」检查新版。开启自动检查后，下载和安装仍由你确认。图中为更新界面测试。"]
];
const tabs = all('[data-view]');
function activate(index) {
  const [wide, small, wideAlt, smallAlt, text] = tour[index];
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index));
    tab.tabIndex = i === index ? 0 : -1;
  });
  find('#gallery').setAttribute('aria-labelledby', tabs[index].id);
  find('#caption').textContent = text;
  for (const [el,name,alt] of [['#screen',wide,wideAlt],['#mobile',small,smallAlt]]) {
    find(el).alt = alt;
    find(el).src = 'assets/' + name + '.png';
  }
}
tabs.forEach((tab,i) => {
  tab.addEventListener('click', () => activate(i));
  tab.addEventListener('keydown', event => {
    const keys = {ArrowRight:(i+1)%tabs.length, ArrowLeft:(i+tabs.length-1)%tabs.length, Home:0, End:tabs.length-1};
    if (Object.hasOwn(keys,event.key)) {
      event.preventDefault();
      const index = keys[event.key];
      tabs[index].focus();
      activate(index);
    }
  });
});
function show(dialog) {
  dialog.showModal();
  dialog.querySelector('.dismiss').focus();
}
all('.shot').forEach(button => button.addEventListener('click', () => {
  const original = button.querySelector('img');
  const image = find('#enlarged');
  image.classList.toggle('portrait',button.classList.contains('phone'));
  image.src = original.src;
  image.alt = original.alt;
  find('#image-title').textContent = original.alt;
  show(find('#lightbox'));
}));
all('dialog').forEach(dialog => {
  dialog.querySelector('.dismiss').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
});
all('.digest').forEach(button => button.addEventListener('click', () => {
  const file = button.dataset.file;
  find('#package').textContent = file;
  find('#checksum').textContent = button.dataset.sha;
  const command = file.includes('Windows') ? 'Get-FileHash -Algorithm SHA256 ' :
    /macOS|iOS/.test(file) ? 'shasum -a 256 ' : 'sha256sum ';
  find('#check-command').textContent = command + file;
  show(find('#verify'));
}));
all('[data-copy]').forEach(btn => {
  const label = btn.querySelector('span');
  const original = label.textContent;
  let reset;
  label.setAttribute('aria-live','polite');
  btn.addEventListener('click', async () => {
    const target = document.getElementById(btn.dataset.copy);
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(target.textContent);
      label.textContent = '已复制';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(target);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
      label.textContent = '请手动复制';
    }
    reset = setTimeout(() => { label.textContent = original; },2200);
  });
});
if (location.hash === '#linux-steps') find('#linux-steps').open = true;
