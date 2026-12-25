import { diagnosticsLines, type NetDiagnostics } from '../networking/netDiagnostics';

/** How often the open view is redrawn. */
const REDRAW_MS = 250;

function button(id: string, text: string, action: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.id = id;
  element.textContent = text;
  element.addEventListener('click', () => {
    // A focused button would take the next Space or Enter instead of the game.
    element.blur();
    action();
  });
  return element;
}

/** `navigator.clipboard` exists only on https and localhost, not on a LAN address. */
async function copyText(text: string, field: HTMLTextAreaElement): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused: try the old way.
  }
  field.value = text;
  field.hidden = false;
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    // Left visible for a manual copy.
  }
  if (copied) {
    field.blur();
    field.hidden = true;
  }
  return copied;
}

/**
 * The network diagnostics view: F3 or `?diag=1`. `frame` is called once per
 * drawn frame.
 */
export function createNetOverlay(diagnostics: NetDiagnostics, open: boolean): { frame(now: number): void } {
  const root = document.createElement('section');
  root.id = 'net-diag';
  root.className = 'net-diag';
  root.setAttribute('aria-label', 'Verkkodiagnostiikka');
  root.hidden = !open;

  const lines = document.createElement('pre');
  lines.id = 'net-diag-lines';
  const status = document.createElement('p');
  status.id = 'net-diag-status';
  status.setAttribute('role', 'status');
  const field = document.createElement('textarea');
  field.id = 'net-diag-json';
  field.readOnly = true;
  field.rows = 6;
  field.hidden = true;

  const json = (): string => JSON.stringify(diagnostics.export(performance.now()), null, 2);
  const save = button('net-diag-save', 'Tallenna JSON', () => {
    const data = diagnostics.export(performance.now());
    const slot = data.matches[data.matches.length - 1]?.slot ?? 'x';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = `turenkifight-diag-${slot}-${data.savedAt.slice(0, 19).replace(/:/g, '-')}Z.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    status.textContent = data.matches.length ? `Tallennettu (${data.matches.length} ottelua).` : 'Tallennettu: ei vielä otteluita.';
  });
  const copy = button('net-diag-copy', 'Kopioi', () => {
    field.hidden = true;
    void copyText(json(), field).then(copied => {
      status.textContent = copied ? 'Kopioitu leikepöydälle.' : 'Kopiointi estetty: valitse teksti ja paina Ctrl+C.';
    });
  });

  const actions = document.createElement('div');
  actions.append(save, copy);
  const hint = document.createElement('p');
  hint.textContent = 'F3 sulkee';
  root.append(lines, actions, status, field, hint);
  document.body.append(root);

  let drawnAt = -Infinity;
  const draw = (now: number): void => {
    drawnAt = now;
    lines.textContent = diagnosticsLines(diagnostics.live(now)).join('\n');
  };
  if (open) draw(performance.now());

  window.addEventListener('keydown', event => {
    if (event.code !== 'F3' || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    // The browser's own F3 is "find next".
    event.preventDefault();
    if (event.repeat) return;
    root.hidden = !root.hidden;
    if (!root.hidden) draw(performance.now());
  });

  return {
    frame(now: number): void {
      diagnostics.frame(now);
      if (!root.hidden && now - drawnAt >= REDRAW_MS) draw(now);
    },
  };
}
