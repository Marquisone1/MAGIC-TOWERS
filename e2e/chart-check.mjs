// Gemeinsame Prüfung des Punkteverlaufs auf dem Ergebnisblatt.
import assert from 'node:assert/strict';

/** Was gerade gezeichnet ist: Linien, Beschriftungen mit ihren Kästen und die Ränder des Blatts. */
export const readChart = (page) => page.evaluate(() => {
  const box = (el) => el.getBoundingClientRect().toJSON();
  const chart = document.querySelector('.chart');
  const pen = document.createElement('canvas').getContext('2d');
  // Kasten um die gedruckten Buchstaben; der Kasten des Browsers enthält viel leere Zeilenhöhe.
  const ink = (el) => {
    const { font, fontSize } = getComputedStyle(el);
    pen.font = font;
    const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = pen.measureText(el.textContent);
    const r = el.getBoundingClientRect();
    const baseline = new DOMPoint(0, Number(el.getAttribute('y'))).matrixTransform(el.getScreenCTM()).y;
    if (!(up > 0) || up > parseFloat(fontSize)) throw new Error(`Schrift nicht messbar: ${font}`);
    return { left: r.left, right: r.right, width: r.width, top: baseline - up, bottom: baseline + down };
  };
  const around = (...list) => {
    const [left, top] = ['left', 'top'].map((k) => Math.min(...list.map((b) => b[k])));
    const [right, bottom] = ['right', 'bottom'].map((k) => Math.max(...list.map((b) => b[k])));
    return { left, top, right, bottom, width: right - left };
  };
  return {
    state: chart.dataset.state,
    chart: box(chart),
    sheet: box(document.querySelector('.results .panel')),
    lines: [...chart.querySelectorAll('.line')].map((el) => ({ id: el.dataset.player, d: el.getAttribute('d'), box: box(el) })),
    labels: [...chart.querySelectorAll('.label')].map((el) => ({
      id: el.dataset.player, name: el.querySelector('.name').textContent, score: el.querySelector('.score').textContent,
      box: around(box(el.querySelector('.mark')), ink(el.querySelector('.name')), ink(el.querySelector('.score'))),
    })),
    scale: [...chart.querySelectorAll('.grid text.on, .clock')].filter((el) => el.textContent).map(ink),
    signs: chart.querySelectorAll('.sign.on').length,
    told: chart.querySelectorAll('figcaption li').length,
    wide: document.querySelector('#results').scrollWidth - document.querySelector('#results').clientWidth,
  };
});

/** Fertiges Bild: eine Linie je Spieler, richtige Endstände, nichts überdeckt sich oder ragt hinaus. */
export function assertChart(view, scores, where) {
  const hit = (r, q) => r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom && q.top < r.bottom;
  const ids = Object.keys(scores).sort();
  assert.equal(view.state, 'done', `${where}: Verlauf nicht fertig`);
  assert.deepEqual(view.lines.map((l) => l.id).sort(), ids, `${where}: eine Linie je Spieler`);
  assert.deepEqual(Object.fromEntries(view.labels.map((l) => [l.id, l.score])), scores, `${where}: Endstände`);
  assert.equal(view.told, ids.length, `${where}: Textfassung`);
  assert.ok(view.wide <= 0, `${where}: Blatt scrollt waagerecht`);
  view.labels.forEach(({ name, box }, i) => {
    assert.ok(box.width > 20 && box.left >= view.sheet.left && box.right <= view.sheet.right
      && box.top >= view.chart.top - 2 && box.bottom <= view.chart.bottom + 1, `${where}: „${name}“ ragt hinaus`);
    for (const other of view.labels.slice(i + 1)) assert.ok(!hit(box, other.box), `${where}: „${name}“ liegt auf „${other.name}“`);
    assert.ok(!view.scale.some((q) => hit(box, q)), `${where}: „${name}“ liegt auf der Skala`);
    assert.ok(!view.lines.some((l) => l.box.right > box.left + 1), `${where}: eine Linie läuft in „${name}“`);
  });
}

/** Punkte aus der Tabelle: Spalte 3 = diese Runde, 4 = gesamt. */
export const tableScores = (page, column) => page.$$eval('#results tbody tr', (rows, n) =>
  Object.fromEntries(rows.map((r) => [r.dataset.player, r.cells[n - 1].textContent])), column);
