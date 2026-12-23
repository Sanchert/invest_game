const UL_ITEM_RE = /^\s*-\s+(.+)$/;
const OL_ITEM_RE = /^\s*(\d+)[.)]\s+(.+)$/;
const UNKNOWN_TAG_RE = /^\s*\[([a-zA-Zа-яА-Я0-9_-]+)\]/;

const ALLOWED_TAGS = new Set(['title', 'sub', 'img', 'ul', 'ol', 'pause']);

export function parseBlocks(text) {
  if (!text) return [];
  const lines = String(text).split(/\r?\n/);
  const blocks = [];
  let para = [];
  let list = null;

  const flushPara = () => {
    const cleaned = para.map((s) => s.replace(/\s+$/, '')).filter((s) => s.trim() !== '');
    para = [];
    if (cleaned.length) {
      blocks.push({ type: 'paragraph', text: cleaned.join('\n').trim() });
    }
  };

  const flushList = () => {
    if (list && list.items.length) {
      blocks.push(list);
    }
    list = null;
  };

  const flushAll = () => {
    flushPara();
    flushList();
  };

  for (const raw of lines) {
    const line = raw;

    if (line.startsWith('\\[')) {
      para.push(line.slice(1));
      continue;
    }

    const close = line.match(/^\s*\[\/(ul|ol)\]\s*$/i);
    if (close) {
      flushList();
      flushPara();
      continue;
    }

    if (list) {
      if (line.trim() === '') continue;

      if (list.type === 'ul') {
        const m = line.match(UL_ITEM_RE);
        if (m) {
          list.items.push({ text: m[1].trim() });
          continue;
        }
      } else {
        const m = line.match(OL_ITEM_RE);
        if (m) {
          list.items.push({ value: parseInt(m[1], 10), text: m[2].trim() });
          continue;
        }
      }

      flushList();
    }

    const title = line.match(/^\[title\]\s*(.*)$/i);
    if (title) {
      flushAll();
      const t = title[1].trim();
      if (t) blocks.push({ type: 'heading', text: t });
      continue;
    }

    const sub = line.match(/^\[sub\]\s*(.*)$/i);
    if (sub) {
      flushAll();
      const t = sub[1].trim();
      if (t) blocks.push({ type: 'subheading', text: t });
      continue;
    }

    if (/^\s*\[pause\]\s*$/i.test(line)) {
      flushAll();
      blocks.push({ type: 'pause' });
      continue;
    }

    const img = line.match(/^\[img\]\s*(\S+)(?:\s*\|\s*(.*))?$/i);
    if (img) {
      flushAll();
      const src = img[1].trim();
      if (src.startsWith('media/')) {
        let caption = (img[2] || '').trim();
        let brief = false;
        const briefMatch = caption.match(/^!brief\b\s*(.*)$/i);
        if (briefMatch) {
          brief = true;
          caption = briefMatch[1].trim();
        }
        blocks.push({ type: 'image', src, caption, brief });
      } else {
        para.push(line);
      }
      continue;
    }

    if (/^\s*\[ul\]\s*$/i.test(line)) {
      flushAll();
      list = { type: 'ul', items: [] };
      continue;
    }

    if (/^\s*\[ol\]\s*$/i.test(line)) {
      flushAll();
      list = { type: 'ol', items: [] };
      continue;
    }

    if (line.trim() === '') {
      flushPara();
    } else {
      para.push(line);
    }
  }

  flushAll();
  return blocks;
}

export function validateNewsText(text) {
  const warnings = [];
  if (!text) return warnings;

  const lines = String(text).split(/\r?\n/);
  let openList = null;

  lines.forEach((line, idx) => {
    const n = idx + 1;

    if (line.startsWith('\\[')) return;

    const close = line.match(/^\s*\[\/(ul|ol)\]\s*$/i);
    if (close) {
      if (openList && openList !== close[1].toLowerCase()) {
        warnings.push(`Строка ${n}: закрывающий тег [/${close[1]}] не совпадает с открытым [${openList}].`);
      }
      openList = null;
      return;
    }

    const open = line.match(/^\s*\[(ul|ol)\]\s*$/i);
    if (open) {
      if (openList) {
        warnings.push(`Строка ${n}: список [${open[1]}] начат до закрытия [${openList}].`);
      }
      openList = open[1].toLowerCase();
      return;
    }

    const img = line.match(/^\s*\[img\]\s*(\S+)/i);
    if (img && !img[1].startsWith('media/')) {
      warnings.push(`Строка ${n}: путь картинки должен начинаться с media/.`);
    }

    const tag = line.match(UNKNOWN_TAG_RE);
    if (tag) {
      const name = tag[1].toLowerCase();
      if (!ALLOWED_TAGS.has(name)) {
        warnings.push(`Строка ${n}: неизвестный тег [${tag[1]}].`);
      }
    }
  });

  if (openList) {
    warnings.push(`Список [${openList}] не закрыт тегом [/${openList}].`);
  }

  return warnings;
}

export function getNewsStats(text) {
  const blocks = parseBlocks(text);
  const countWords = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

  let words = 0;
  let images = 0;

  for (const b of blocks) {
    if (b.type === 'image') {
      if (!b.brief) {
        images += 1;
        words += countWords(b.caption);
      }
    } else if (b.type === 'list') {
      for (const item of b.items) words += countWords(item.text);
    } else if (b.type === 'heading' || b.type === 'subheading' || b.type === 'paragraph') {
      words += countWords(b.text);
    }
  }

  return { words, images, blocks: blocks.length };
}
