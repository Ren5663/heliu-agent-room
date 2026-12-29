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
  ['tour-desktop','tour-phone','电脑端主 Bot 对话和协作室入口','手机端主 Bot 汇报和交付文件','只发一条需求。主 Bot 安排会话、指定 Leader，完成后把交付说明和文件带回对话。'],
  ['desktop','mobile-board','任务看板与交付进度','任务看板','看任务卡的负责人、依赖关系与复核结果。进度按里程碑估算，剩余时间会随协作更新。'],
  ['discussion','mobile-chat','协作群聊与消息记录','协作群聊','跟进组长的派工和成员的交接。随时提问、给建议，或者补充一条必须满足的新要求。'],
  ['member-settings','phone-team','设置成员模型和思考强度','成员与团队设置','每间协作室支持 2–6 个会话，可以来自同一个 CLI。为每个成员指定模型、思考强度和擅长的工作，保存后可复用团队。'],
  ['diff','mobile-files','文件版本和候选差异','交付文件','展开交付文件，查看版本变化与复核结果。需要继续开发时，可以下载 ZIP、补丁和协作报告。'],
  ['update-windows','update-android','Windows 版本与更新面板','Android 版本与更新面板','打开「版本与更新」即可检查新版。设定提醒后，下载和安装都由你确认。图中为更新界面测试。']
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
