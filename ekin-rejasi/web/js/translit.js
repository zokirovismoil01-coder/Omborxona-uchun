/*
 * O'zbek lotin yozuvidan kirill yozuviga o'girish (keksa fermerlar uchun).
 * Interfeys lotinda yoziladi, "Кирилл" tanlansa ekrandagi matn avtomatik o'giriladi.
 * class="notr" yoki translate="no" bo'lgan elementlar o'girilmaydi.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Translit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const AP = /['’‘ʻʼ`]/;
  const MAP = {
    a: 'а', b: 'б', c: 'ц', d: 'д', e: 'е', f: 'ф', g: 'г', h: 'ҳ', i: 'и', j: 'ж', k: 'к', l: 'л', m: 'м',
    n: 'н', o: 'о', p: 'п', q: 'қ', r: 'р', s: 'с', t: 'т', u: 'у', v: 'в', w: 'в', x: 'х', y: 'й', z: 'з',
  };
  const Y = { o: 'ё', u: 'ю', a: 'я', e: 'е' };
  const VOWEL = /[aeiouаеиоуўэ]/i;

  function word(w) {
    let out = '';
    for (let i = 0; i < w.length; i++) {
      const ch = w[i];
      const lo = ch.toLowerCase();
      const up = ch !== lo;
      const next = w[i + 1] || '';
      const nx = next.toLowerCase();
      let r;
      let skip = 0;
      if ((lo === 'o' || lo === 'g') && AP.test(next)) {
        r = lo === 'o' ? 'ў' : 'ғ';
        skip = 1;
      } else if (lo === 's' && nx === 'h') {
        r = 'ш';
        skip = 1;
      } else if (lo === 'c' && nx === 'h') {
        r = 'ч';
        skip = 1;
      } else if (lo === 'y' && Y[nx] && !(nx === 'o' && AP.test(w[i + 2] || ''))) {
        r = Y[nx];
        skip = 1;
      } else if (AP.test(ch)) {
        r = i > 0 && i < w.length - 1 ? 'ъ' : ch;
      } else if (lo === 'e') {
        r = i === 0 || VOWEL.test(w[i - 1]) ? 'э' : 'е';
      } else {
        r = MAP[lo] || ch;
      }
      out += up ? r.toUpperCase() : r;
      i += skip;
    }
    return out;
  }

  function text(s) {
    return String(s).replace(/[A-Za-z][A-Za-z'’‘ʻʼ`]*/g, (w) => {
      // Qisqartmalar (CSV, SMS, GPS) va lotin belgili nomlar o'girilmaydi
      if (w.length > 1 && w === w.toUpperCase()) return w;
      return word(w);
    });
  }

  function apply(root) {
    if (!root || typeof document === 'undefined') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || p.closest('.notr,script,style,textarea,[translate="no"]')) return NodeFilter.FILTER_REJECT;
        return /[A-Za-z]/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((n) => { n.nodeValue = text(n.nodeValue); });
    root.querySelectorAll('[placeholder],[title],[aria-label]').forEach((el) => {
      if (el.closest('.notr')) return;
      ['placeholder', 'title', 'aria-label'].forEach((a) => {
        if (el.hasAttribute(a)) el.setAttribute(a, text(el.getAttribute(a)));
      });
    });
  }

  return { word, text, apply };
});
