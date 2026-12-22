'use strict';

const byId = id => document.getElementById(id);
const settingsKey = 'yushi.countdown.settings';
const noteKey = 'yushi.countdown.intention';
const example = { birthday: '1996-08-12', age: 80 };
const numberFormat = new Intl.NumberFormat('en-US');
const svgNamespace = 'http://www.w3.org/2000/svg';
const birthday = byId('birthday');
const targetAge = byId('target-age');
const settingsDialog = byId('settings-dialog');
const noteDialog = byId('note-dialog');
const todayDialog = byId('today-dialog');
const dive = byId('dive');
const noteInput = byId('note');
const sky = byId('sky');
const map = byId('map');
const slider = byId('month-index');
const readout = byId('point-readout');
const nowPoint = byId('now-point');
const selection = byId('selection');
const digits = ['days', 'hours', 'minutes', 'seconds'].map(byId);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let settings = null;
let intention = null;
let deadline = null;
let points = [];
let current = -1;
let pinned = -1;
let inspected = -1;
let timer;
let toastTimer;
let zoomFrame;

function localDate(year, month, day) {
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month - 1, day);
  return date;
}

function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

function birthParts(value) {
  return value.split('-').map(Number);
}

function monthStart(parts, offset) {
  const [year, month, day] = parts;
  const nextMonth = month + offset;
  return localDate(year, nextMonth, Math.min(day, localDate(year, nextMonth + 1, 0).getDate()));
}

function validSettings(value) {
  if (!value || typeof value.birthday !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.birthday)) return false;
  if (!Number.isInteger(value.age) || value.age < 1 || value.age > 150) return false;
  const [year, month, day] = birthParts(value.birthday);
  const born = localDate(year, month, day);
  return year >= 1 && dateKey(born) === value.birthday && born <= new Date();
}

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}

function writeStored(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

function announce(text) {
  clearTimeout(toastTimer);
  const notice = byId('notice');
  notice.textContent = text;
  toastTimer = setTimeout(() => { notice.textContent = ''; }, 3600);
}

function circle(attributes) {
  const node = document.createElementNS(svgNamespace, 'circle');
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function makeDust() {
  const fragment = document.createDocumentFragment();
  let seed = 6487;
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let index = 0; index < 112; index += 1) {
    const xPos = 12 + sample() * 616;
    const yPos = 9 + sample() * 482;
    if (Math.hypot(xPos - 320, yPos - 250) < 215) continue;
    fragment.append(circle({ cx: xPos, cy: yPos, r: .35 + sample() * .85, opacity: .15 + sample() * .48, class: 'dust' }));
  }
  byId('dust').append(fragment);
}

function buildAtlas(parts, count) {
  current = -2;
  pinned = -1;
  inspected = -2;
  const fragment = document.createDocumentFragment();
  const turns = Math.min(11.5, Math.max(1.35, Math.sqrt(count) / 2.75));
  const radius = count <= 120 ? 190 : 220;
  points = Array.from({ length: count }, (_, index) => {
    const fraction = Math.sqrt(index / (count - 1));
    const angle = -Math.PI / 2 + Math.PI * 2 * turns * fraction;
    const distance = 16 + fraction * (radius - 16);
    const xPos = Number((320 + Math.cos(angle) * distance).toFixed(2));
    const yPos = Number((250 + Math.sin(angle) * distance).toFixed(2));
    const node = circle({ cx: xPos, cy: yPos, r: count > 1400 ? 1.23 : 1.68, class: 'point' });
    fragment.append(node);
    return { xPos, yPos, start: monthStart(parts, index).getTime(), node };
  });
  byId('marks').replaceChildren(fragment);
  byId('trail').setAttribute('d', points.map(({ xPos, yPos }, index) => `${index === 0 ? 'M' : 'L'}${xPos} ${yPos}`).join(' '));
  slider.max = count;
}

function activeMonth(timestamp) {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].start <= timestamp) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function describe(index) {
  const date = new Date(points[index].start);
  const phase = index === current ? '此刻' : index < current ? '已度过' : '尚未到来';
  return `第 ${index + 1} 个月 · ${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日起 · ${phase}`;
}

function inspect(index, syncSlider = false, force = false) {
  if (!force && index === inspected) return;
  inspected = index;
  const active = index < 0 ? Math.min(current, points.length - 1) : index;
  if (active >= 0 && (syncSlider || index < 0)) {
    slider.value = active + 1;
    slider.setAttribute('aria-valuetext', describe(active));
  }
  if (index >= 0) {
    const point = points[index];
    selection.setAttribute('cx', point.xPos);
    selection.setAttribute('cy', point.yPos);
    selection.setAttribute('visibility', 'visible');
    readout.textContent = describe(index);
  } else {
    selection.setAttribute('visibility', 'hidden');
    readout.textContent = current === points.length ? '已抵达目标。仍然可以回望每一颗星。' : current < 0 ? '移动指针或点触星图，查看某个月。' : describe(current);
  }
}

function markTime(timestamp) {
  const next = timestamp >= deadline.getTime() ? points.length : activeMonth(timestamp);
  if (next === current) return;
  current = next;
  points.forEach((point, index) => {
    point.node.classList.toggle('past', index < current);
    point.node.classList.toggle('current', index === current);
  });
  const active = points[current];
  if (active) nowPoint.setAttribute('transform', `translate(${active.xPos} ${active.yPos})`);
  nowPoint.setAttribute('visibility', active ? 'visible' : 'hidden');
  inspect(inspected < 0 ? -1 : inspected, true, true);
}

function tick() {
  clearTimeout(timer);
  const timestamp = Date.now();
  const left = Math.max(0, deadline.getTime() - timestamp);
  const total = Math.ceil(left / 1000);
  const values = [numberFormat.format(Math.floor(total / 86400)), ...[3600, 60, 1].map((unit, index) => String(Math.floor(total / unit) % (index === 0 ? 24 : 60)).padStart(2, '0'))];
  values.forEach((value, index) => {
    if (digits[index].textContent !== value) digits[index].textContent = value;
  });
  const state = byId('clock-state');
  const label = settings ? (left ? '倒计时中' : '已到达') : '演示数据';
  if (state.textContent !== label) state.textContent = label;
  state.dataset.state = settings && left ? 'running' : 'idle';
  markTime(timestamp);
  if (todayDialog.open) updateToday(timestamp, values);
  if ((left || todayDialog.open) && !document.hidden) {
    timer = setTimeout(tick, (left ? left % 1000 || 1000 : 1000 - timestamp % 1000) + 10);
  }
}

function replay(element, className) {
  if (reducedMotion.matches) return;
  element.classList.remove(className);
  element.getBoundingClientRect();
  element.classList.add(className);
}

function refresh(animate = false) {
  const { birthday: value, age } = settings || example;
  const parts = birthParts(value);
  const count = age * 12;
  deadline = monthStart(parts, count);
  byId('target-date').textContent = `${settings ? '' : '示例 · '}${age} 岁生日 / ${dateKey(deadline)}`;
  byId('start').firstElementChild.textContent = settings ? '调整我的星图' : '生成我的星图';
  buildAtlas(parts, count);
  tick();
  if (animate) replay(sky, 'reveal');
}

function pointerPosition(event) {
  const matrix = map.getScreenCTM();
  return matrix ? new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()) : null;
}

function nearest(position) {
  let index = -1;
  let closest = 27 ** 2;
  points.forEach((point, candidate) => {
    const distance = (point.xPos - position.x) ** 2 + (point.yPos - position.y) ** 2;
    if (distance < closest) { closest = distance; index = candidate; }
  });
  return index;
}

function isNowStar(position) {
  const star = points[current];
  if (!star) return false;
  const scale = Math.abs(map.getScreenCTM()?.a || 1);
  return Math.hypot(position.x - star.xPos, position.y - star.yPos) <= Math.max(8, 12 / scale);
}

map.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch') return;
  const position = pointerPosition(event);
  if (!position) return;
  if (!reducedMotion.matches) {
    map.style.setProperty('--drift-x', `${(position.x - 320) / 48}px`);
    map.style.setProperty('--drift-y', `${(position.y - 250) / 48}px`);
  }
  const index = nearest(position);
  map.toggleAttribute('data-dive-target', isNowStar(position));
  inspect(index >= 0 ? index : pinned);
});

map.addEventListener('pointerleave', () => {
  map.style.removeProperty('--drift-x');
  map.style.removeProperty('--drift-y');
  map.removeAttribute('data-dive-target');
  inspect(pinned);
});

map.addEventListener('click', event => {
  const position = pointerPosition(event);
  if (!position) return;
  if (isNowStar(position)) {
    openToday();
    return;
  }
  pinned = nearest(position);
  inspect(pinned, true, true);
});

slider.addEventListener('input', () => {
  pinned = Number(slider.value) - 1;
  inspect(pinned, true, true);
});

byId('jump-now').addEventListener('click', () => {
  pinned = -1;
  inspect(-1, true, true);
  slider.focus();
});

const twoDigits = value => String(value).padStart(2, '0');

function dayPoint(fraction, radius) {
  const angle = fraction * 2 * Math.PI;
  return [150 + Math.sin(angle) * radius, 150 - Math.cos(angle) * radius];
}

function makeDayTicks() {
  const fragment = document.createDocumentFragment();
  for (let hour = 0; hour < 24; hour += 1) {
    const major = hour % 6 === 0;
    const [startX, startY] = dayPoint(hour / 24, major ? 88 : 93);
    const [endX, endY] = dayPoint(hour / 24, 97);
    const line = document.createElementNS(svgNamespace, 'line');
    for (const [key, value] of Object.entries({ x1: startX, y1: startY, x2: endX, y2: endY, class: 'day-tick' })) line.setAttribute(key, value);
    fragment.append(line);
  }
  byId('day-ticks').append(fragment);
}

function updateToday(timestamp, [days, hours, minutes, seconds]) {
  const now = new Date(timestamp);
  const hour = now.getHours();
  const minute = now.getMinutes();
  const fraction = (hour * 3600 + minute * 60 + now.getSeconds()) / 86400;
  const [starX, starY] = dayPoint(fraction, 101);
  const time = `${twoDigits(hour)}:${twoDigits(minute)}`;
  const today = dateKey(now);
  const clock = byId('day-time');
  if (clock.textContent !== time) {
    clock.textContent = time;
    clock.dateTime = time;
  }
  const date = byId('today-date');
  if (date.textContent !== today) date.textContent = today;
  byId('day-star').setAttribute('cx', starX);
  byId('day-star').setAttribute('cy', starY);
  byId('day-elapsed').setAttribute('stroke-dasharray', `${100 * fraction} 100`);
  byId('today-count-label').textContent = settings ? '距目标生日' : '示例 · 距目标生日';
  byId('today-count').textContent = `${days} 天 ${hours}:${minutes}:${seconds}`;
  renderTodayNote(today);
}

function renderTodayNote(today = dateKey(new Date())) {
  const todayNote = intention?.date === today ? intention.text : '';
  const output = byId('today-note');
  output.hidden = !todayNote;
  if (output.textContent !== todayNote) output.textContent = todayNote;
  const label = byId('today-write').firstElementChild;
  const text = todayNote ? '改写这一小时' : '写下这一小时';
  if (label.textContent !== text) label.textContent = text;
}

function resetZoom() {
  cancelAnimationFrame(zoomFrame);
  map.setAttribute('viewBox', '0 0 640 500');
}

function animateDive(star) {
  const start = performance.now();
  const draw = timestamp => {
    const progress = Math.min(1, Math.max(0, (timestamp - start) / 820));
    const eased = progress ** 1.75;
    const scale = 1 / (1 + 24 * eased);
    const centerX = 320 + (star.xPos - 320) * eased;
    const centerY = 250 + (star.yPos - 250) * eased;
    const width = 640 * scale;
    const height = 500 * scale;
    map.setAttribute('viewBox', `${centerX - width / 2} ${centerY - height / 2} ${width} ${height}`);
    if (progress < 1) zoomFrame = requestAnimationFrame(draw);
  };
  zoomFrame = requestAnimationFrame(draw);
}

function openToday() {
  if (todayDialog.open) return;
  const star = points[current] || { xPos: 320, yPos: 250 };
  const animate = !reducedMotion.matches;
  todayDialog.classList.toggle('arriving', animate);
  todayDialog.showModal();
  todayDialog.scrollTop = 0;
  tick();
  if (animate) {
    map.scrollIntoView({ block: 'center', inline: 'nearest' });
    animateDive(star);
  }
}

dive.addEventListener('click', openToday);
byId('leave-today').addEventListener('click', () => todayDialog.close());
todayDialog.addEventListener('close', () => {
  resetZoom();
  tick();
  dive.focus({ preventScroll: true });
});
reducedMotion.addEventListener('change', event => { if (event.matches) resetZoom(); });

function showSettings() {
  birthday.max = dateKey(new Date());
  birthday.value = settings?.birthday || '';
  birthday.setCustomValidity('');
  targetAge.value = settings?.age || example.age;
  byId('clear').hidden = !settings;
  settingsDialog.showModal();
}

byId('start').addEventListener('click', showSettings);
byId('open-settings').addEventListener('click', showSettings);
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
birthday.addEventListener('input', () => birthday.setCustomValidity(''));

byId('settings-form').addEventListener('submit', event => {
  event.preventDefault();
  const value = { birthday: birthday.value, age: targetAge.valueAsNumber };
  if (!validSettings(value)) {
    birthday.setCustomValidity('请输入不晚于今天的有效出生日期。');
    birthday.reportValidity();
    return;
  }
  settings = value;
  const saved = writeStored(settingsKey, value);
  settingsDialog.close();
  refresh(true);
  announce(saved ? '星图已生成，设定已保存在本机。' : '星图已生成，但浏览器不允许本地保存。');
});

byId('clear').addEventListener('click', () => {
  const removed = writeStored(settingsKey, null);
  settings = null;
  settingsDialog.close();
  refresh(true);
  announce(removed ? '已清除出生设定，回到演示星图。' : '已回到演示星图，但无法清除浏览器内的设定。');
});

function renderIntention() {
  const text = byId('intention-text');
  text.hidden = !intention;
  text.textContent = intention?.text || '';
  byId('intention-date').textContent = intention ? `FIELD NOTE / ${intention.date}` : 'FIELD NOTE / 01';
  byId('open-note').firstChild.nodeValue = intention ? '编辑此刻 ' : '写下这一刻 ';
  renderTodayNote();
}

function openNote() {
  const canEdit = intention && (!todayDialog.open || intention.date === dateKey(new Date()));
  noteInput.value = canEdit ? intention.text : '';
  noteInput.setCustomValidity('');
  byId('clear-note').hidden = !canEdit;
  noteDialog.showModal();
}

byId('open-note').addEventListener('click', openNote);
byId('today-write').addEventListener('click', openNote);

noteInput.addEventListener('input', () => noteInput.setCustomValidity(''));

byId('note-form').addEventListener('submit', event => {
  event.preventDefault();
  const text = noteInput.value.trim();
  if (!text) {
    noteInput.setCustomValidity('先写下一件你想做的事。');
    noteInput.reportValidity();
    return;
  }
  intention = { text, date: dateKey(new Date()) };
  const saved = writeStored(noteKey, intention);
  noteDialog.close();
  renderIntention();
  const burst = byId('burst');
  burst.setAttribute('cx', points[current]?.xPos ?? 320);
  burst.setAttribute('cy', points[current]?.yPos ?? 250);
  replay(burst, 'lit');
  replay(document.querySelector('.intention'), 'lit');
  if (todayDialog.open) replay(todayDialog.firstElementChild, 'lit');
  announce(saved ? '这一刻，已记下。' : '这一刻已写下，但浏览器不允许本地保存。');
});

byId('clear-note').addEventListener('click', () => {
  const removed = writeStored(noteKey, null);
  intention = null;
  noteDialog.close();
  renderIntention();
  announce(removed ? '已删除留言。' : '已移除页面上的留言，但无法清除本地副本。');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else tick();
});

const restoredSettings = readStored(settingsKey);
const restoredNote = readStored(noteKey);
if (validSettings(restoredSettings)) settings = restoredSettings;
if (restoredNote && typeof restoredNote.text === 'string' && restoredNote.text.trim() && restoredNote.text.length <= 100 && typeof restoredNote.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(restoredNote.date)) intention = restoredNote;
makeDust();
makeDayTicks();
renderIntention();
refresh();
