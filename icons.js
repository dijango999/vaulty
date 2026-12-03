// Vaulty line icons – one simple, minimal style everywhere (24×24, 1.8 stroke, currentColor).
// The app's text still uses emoji shortcodes; this swaps every colourful emoji for a matching line icon as it appears.

const P = {
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  files: '<path d="M15 3H9a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7z"/><path d="M15 3v4h4M5 7v12a2 2 0 0 0 2 2h8"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  book: '<path d="M12 6.5C10.5 5 8 4.5 4 4.5v14c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-14c-4 0-6.5.5-8 2z"/><path d="M12 6.5v14"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m20.5 16-4.5-4.5L7 20"/>',
  camera: '<path d="M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/>',
  home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.3 6.8C3.9 8.5 2.5 12 2.5 12S6 18.5 12 18.5c1.7 0 3.2-.5 4.4-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  pencil: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5"/>',
  inbox: '<path d="M12 3v11M7.5 9.5 12 14l4.5-4.5"/><path d="M3.5 14v4a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-4"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21C9.5 18.4 8.2 15.4 8.2 12S9.5 5.6 12 3z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7M17 6l2.5 2.5M14.5 8.5l2 2"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.6L16 9.5"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6.5 2.5 8.5 2.5 8.5h-17S6 15.5 6 9z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  belloff: '<path d="M3 3l18 18M8.7 4.2A6 6 0 0 1 18 9c0 3.2.6 5.3 1.3 6.6M17 17.5H3.5S6 15.5 6 9c0-.6.1-1.2.2-1.7M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.3a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.3-2.5 3.8M12 17.2v.1"/>',
  tag: '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.4 1.4 0 0 1 0 2l-7 7a1.4 1.4 0 0 1-2 0z"/><circle cx="8" cy="8" r="1.4"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.5M18 14.8c2 .8 3.2 2.5 3.5 5.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.2-4 4-6 7.5-6s6.3 2 7.5 6"/>',
  usercheck: '<circle cx="9.5" cy="8" r="4"/><path d="M2.5 20.5c1-3.8 3.6-6 7-6 1.8 0 3.3.6 4.4 1.6M15.5 18l2 2 4-4.5"/>',
  clip: '<path d="m20 11.5-8.2 8.2a5 5 0 0 1-7-7L13 4.5a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6"/>',
  refresh: '<path d="M20.5 12a8.5 8.5 0 1 1-2.5-6l2.5 2.5"/><path d="M20.5 3.5v5h-5"/>',
  car: '<path d="M5 16.5h14M3.5 13l2-5.2A2 2 0 0 1 7.4 6.5h9.2a2 2 0 0 1 1.9 1.3l2 5.2v4.5a1 1 0 0 1-1 1h-1.5M3.5 13v4.5a1 1 0 0 0 1 1H6M3.5 13h17"/><circle cx="7.5" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/>',
  bike: '<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5 9 9h5.5l4 7.5M12 9l-1.5-3h-2M14.5 9 17 5.5h2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
  alert: '<path d="M10.3 4.2a2 2 0 0 1 3.4 0l7.6 13.3a2 2 0 0 1-1.7 3H4.4a2 2 0 0 1-1.7-3z"/><path d="M12 9.5v4.5M12 17.2v.1"/>',
  wallet: '<path d="M4 7.5V18a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-3M4 7.5A2.5 2.5 0 0 1 6.5 5H17v2.5"/><path d="M4 7.5h15a1 1 0 0 1 1 1V12h-4a2 2 0 0 0 0 4h4"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
  bank: '<path d="M3 9.5 12 4l9 5.5M4.5 20h15M5.5 10.5v7M10 10.5v7M14 10.5v7M18.5 10.5v7"/>',
  plug: '<path d="M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4"/>',
  face: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.5v1M15 9.5v1M12 9.5V13h-1M9.5 15.5a3.5 3.5 0 0 0 5 0"/>',
  finger: '<path d="M12 11v3.5a8 8 0 0 1-1.5 4.7M8.5 7.2A5 5 0 0 1 17 11v1.5M7 11a5 5 0 0 1 .3-1.7M15.6 15.5a12 12 0 0 1-1.3 4.5M7.3 14.5a11 11 0 0 1-.8 3.5M5 7.5A8 8 0 0 1 20 11v2.5"/>',
  dot: '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>',
  feather: '<path d="M20 4c-7 0-12 4.5-12 11v5M8 15h6.5M20 4c0 7-3.5 11-8.5 11"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  building: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M9 7.5h1M14 7.5h1M9 11.5h1M14 11.5h1M9 15.5h1M14 15.5h1M10.5 20.5v-2.5h3v2.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  chat: '<path d="M4 5.5h16a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1h-9l-4.5 3.5V17H4a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  cloud: '<path d="M7 18.5h10.5a4 4 0 0 0 .6-8 6 6 0 0 0-11.6 1.5A3.3 3.3 0 0 0 7 18.5z"/>',
  printer: '<path d="M7 8V3.5h10V8M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="6.5" rx="1"/>',
  briefcase: '<rect x="3" y="7.5" width="18" height="12.5" rx="2"/><path d="M8.5 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v2M3 12.5h18"/>',
  hourglass: '<path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 4.5 4.5 5.5 4.5 8.5s-4.5 4-4.5 8.5M16.5 3.5c0 4.5-4.5 5.5-4.5 8.5s4.5 4 4.5 8.5"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6"/>',
  chart: '<path d="M4 20.5h16M7 17v-5M12 17V7M17 17v-8"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  up: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  logout: '<path d="M14.5 4.5h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3M10 16.5 5.5 12 10 7.5M5.5 12h10"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="m3.5 7 8.5 6.5L20.5 7"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5"/><path d="M3.5 3.5v5h5M12 7.5V12l3 2"/>',
  idcard: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="8.5" cy="11" r="2.2"/><path d="M5.5 16c.6-1.5 1.7-2.3 3-2.3s2.4.8 3 2.3M14.5 10h4M14.5 13.5h3"/>',
  passport: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10.5" r="3"/><path d="M9 10.5h6M12 7.5c1 .8 1 5.2 0 6M9.5 17h5"/>',
  steering: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3.5 11c5-1.5 12-1.5 17 0M10.5 13.5 8 20.5M13.5 13.5l2.5 7"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.5 3 8 7 9.5 4-1.5 7-5 7-9.5V6z"/>',
  health: '<path d="M12 20s-7.5-4.5-7.5-10a4.3 4.3 0 0 1 7.5-2.8A4.3 4.3 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z"/><path d="M8.5 11.5h2l1-2 1.5 4 1-2h1.5"/>',
  grad: '<path d="m2.5 9 9.5-4.5L21.5 9 12 13.5z"/><path d="M6.5 11v4.5c1.5 1.5 3.5 2 5.5 2s4-.5 5.5-2V11M21.5 9v5"/>',
  heart: '<path d="M12 20s-7.5-4.5-7.5-10a4.3 4.3 0 0 1 7.5-2.8A4.3 4.3 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z"/>',
  plane: '<path d="M10.5 13.5 3 11l1.5-1.5 7 .5 4.5-5a1.8 1.8 0 0 1 2.5 2.5l-5 4.5.5 7L12.5 21 10 13.5z"/>',
  school: '<path d="M4 20.5V10l8-5 8 5v10.5M2.5 20.5h19M10 20.5v-4h4v4M12 10.5v.1"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.7-.8 1.4-1.8-.4-1.2.4-2.2 1.6-2.2h2A3.5 3.5 0 0 0 20.5 13 9 9 0 0 0 12 3.5z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="14.5" cy="7.5" r="1"/>',
  sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  broom: '<path d="M15 3.5 11 10M7.5 10.5h7l1.5 3.5-1.5 6.5h-7L6 14z"/><path d="M9 14.5v3M12 14.5v3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  layers: '<path d="m12 3.5 9 4.5-9 4.5-9-4.5z"/><path d="m3 12.5 9 4.5 9-4.5M3 16.5l9 4.5 9-4.5"/>',
  receipt: '<path d="M6 3.5h12v17l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>',
  laptop: '<rect x="4.5" y="5" width="15" height="10.5" rx="1.5"/><path d="M2.5 19h19"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
};
const MAP = {
  '📄': 'file', '📑': 'files', '📕': 'file', '📝': 'pencil', '🧾': 'receipt', '🔒': 'lock', '🔐': 'lock', '🔓': 'unlock',
  '🗄': 'archive', '🗄️': 'archive', '🫙': 'archive', '🗑': 'trash', '🗑️': 'trash', '🧨': 'trash', '📖': 'book', '📚': 'book',
  '🖼️': 'image', '🖼': 'image', '📷': 'camera', '📸': 'camera', '🏠': 'home', '🏡': 'home', '👁': 'eye', '👁️': 'eye', '🙈': 'eyeoff',
  '📋': 'copy', '📥': 'inbox', '📁': 'folder', '📂': 'folder', '🗂️': 'layers', '🗂': 'layers', '🌍': 'globe', '🌎': 'globe', '🌏': 'globe',
  '🔑': 'key', '🎉': 'check', '✅': 'check:ok', '🔔': 'bell', '🔕': 'belloff', '🤔': 'help', '❔': 'help', '❓': 'help', '🏷️': 'tag', '🏷': 'tag',
  '📌': 'pin', '🧩': 'usercheck', '📎': 'clip', '🔄': 'refresh', '🔁': 'refresh', '🚗': 'car', '🏍️': 'bike', '🏍': 'bike', '📅': 'calendar',
  '🔗': 'link', '⚠️': 'alert', '⚠': 'alert', '💰': 'wallet', '💳': 'card', '🏦': 'bank', '🔌': 'plug', '🙂': 'face', '👆': 'finger',
  '🟥': 'dot', '🟧': 'dot', '🟨': 'dot', '⏸': 'pause', '⏸️': 'pause', '🪶': 'feather', '☰': 'menu', '🏙️': 'building', '🏙': 'building',
  '🏛️': 'bank', '🏛': 'bank', '🎙️': 'mic', '🎙': 'mic', '💬': 'chat', '🎯': 'target', '☁': 'cloud', '☁️': 'cloud', '🖨️': 'printer', '🖨': 'printer',
  '🧑‍💼': 'briefcase', '⏳': 'hourglass', '🤝': 'share', '📊': 'chart', '🌙': 'moon', '☀️': 'sun', '☀': 'sun', '⬆️': 'up', '🚪': 'logout',
  '👪': 'users', '👨‍👩‍👧‍👦': 'users', '👥': 'users', '✉️': 'mail', '✉': 'mail', '🕘': 'history', '🪪': 'idcard', '🛂': 'passport', '🚦': 'steering',
  '🛡️': 'shield', '🛡': 'shield', '🩺': 'health', '🎓': 'grad', '💼': 'briefcase', '💍': 'heart', '✈️': 'plane', '✈': 'plane', '🏫': 'school',
  '🎨': 'palette', '✨': 'sparkles', '🧹': 'broom', '🔍': 'search', '🔎': 'search', '🧺': 'layers', '✎': 'pencil', '⚙️': 'sliders', '🚘': 'car',
  '🏢': 'building', '🏘️': 'home', '💡': 'help', '📍': 'pin', '🧳': 'briefcase', '🕋': 'pin', '📃': 'file', '📜': 'file', '🧑': 'user', '👤': 'user', '💻': 'laptop', '🖥️': 'laptop', '🖥': 'laptop',
};
export const icon = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.file}</svg>`;
const keys = Object.keys(MAP).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const RE = new RegExp(`(${keys.join('|')})\\uFE0F?`, 'gu');
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'svg', 'SVG', 'TITLE']);

function convertText(node) {
  const t = node.nodeValue; RE.lastIndex = 0;
  if (!t || !RE.test(t)) return;
  const parent = node.parentNode; if (!parent || SKIP.has(parent.nodeName) || parent.closest?.('.bub,[data-noicon]')) return;
  if (parent.nodeName === 'OPTION') { node.nodeValue = t.replace(RE, '').replace(/^\s+/, ''); return; }
  RE.lastIndex = 0;
  const frag = document.createDocumentFragment(); let last = 0, m;
  while ((m = RE.exec(t))) {
    if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
    const [nm, cl] = MAP[m[1]].split(':'); const span = document.createElement('span'); span.className = 'icw' + (cl ? ' ' + cl : ''); span.innerHTML = icon(nm); frag.appendChild(span);
    last = m.index + m[0].length;
  }
  if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
  parent.replaceChild(frag, node);
}
function walk(root) {
  if (root.nodeType === 3) return convertText(root);
  if (root.nodeType !== 1 || SKIP.has(root.nodeName)) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const list = [];
  while (tw.nextNode()) list.push(tw.currentNode);
  list.forEach(convertText);
}
/** Start swapping emoji for line icons everywhere (now and for anything added later). */
export function startIcons() {
  walk(document.body);
  new MutationObserver((muts) => { for (const m of muts) { if (m.type === 'characterData') convertText(m.target); else m.addedNodes.forEach(walk); } })
    .observe(document.body, { childList: true, subtree: true, characterData: true });
}
