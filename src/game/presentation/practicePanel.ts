/**
 * The panel under a practice match: the opponent, the item, the way back and
 * the move list of the keyboard player and a gamepad. Presentation only.
 */
import { displayKey, type KeyboardLayout } from '../input/keyboardMapping';
import { isLookId, LOOK_NAMES, LOOK_SPECIALS } from '../session/playerIdentity';
import { PRACTICE_BEHAVIOURS, type PracticeBehaviour } from '../simulation/practice';
import { ITEM_KINDS } from '../simulation/items';
import { SPECIALS } from '../simulation/specials';
import type { ObjectKind } from '../simulation/types';

export type PracticeMove = { readonly name: string; readonly keys: string; readonly pad: string };

export const PRACTICE_BEHAVIOUR_NAMES: Record<PracticeBehaviour, string> = { stand: 'Stands', block: 'Blocks', bot: 'Bot' };

/** The moves with the keys and the costume the player has now. A new move is one row here. */
export function practiceMoves(layout: KeyboardLayout, look: string): PracticeMove[] {
  const key = (code: string): string => displayKey(code) || '—';
  const chord = (a: string, b: string): string => `${key(a)} + ${key(b)}`;
  return [
    { name: 'MOVE', keys: [layout.moveY[0], layout.moveX[0], layout.moveY[1], layout.moveX[1]].map(key).join(' '), pad: 'Left stick / D-pad' },
    { name: 'JUMP', keys: key(layout.jump), pad: 'A' },
    { name: 'PUNCH / USE ITEM', keys: key(layout.punch), pad: 'X' },
    { name: 'KICK', keys: key(layout.kick), pad: 'B' },
    { name: 'JUMP KICK (in the air)', keys: key(layout.jumpkick), pad: 'Y' },
    { name: 'THROW ITEM OR FOE', keys: chord(layout.punch, layout.kick), pad: 'X + B' },
    { name: 'GUARD', keys: chord(layout.punch, layout.jump), pad: 'X + A' },
    ...(isLookId(look) ? [{ name: `SPECIAL: ${SPECIALS[LOOK_SPECIALS[look]].name} (${LOOK_NAMES[look]})`,
      keys: chord(layout.kick, layout.jump), pad: 'B + A' }] : []),
  ];
}

export type PracticePanelActions = {
  behaviour(behaviour: PracticeBehaviour): void;
  item(item: ObjectKind | null): void;
  reset(): void;
  leave(): void;
};

export class PracticePanel {
  private readonly root = document.getElementById('practice-panel');
  private readonly behaviour = document.getElementById('practice-behaviour') as HTMLSelectElement | null;
  private readonly item = document.getElementById('practice-item') as HTMLSelectElement | null;
  private readonly moves = document.getElementById('practice-moves');
  private shownMoves = '';
  private readonly abort = new AbortController();

  constructor(actions: PracticePanelActions) {
    const signal = this.abort.signal;
    this.behaviour?.replaceChildren(...PRACTICE_BEHAVIOURS.map(id => new Option(PRACTICE_BEHAVIOUR_NAMES[id], id)));
    this.item?.replaceChildren(new Option('None', ''),
      ...ITEM_KINDS.map(kind => new Option(kind[0]!.toUpperCase() + kind.slice(1), kind)));
    // A used control gives the keyboard back to the fighter.
    this.behaviour?.addEventListener('change', () => {
      actions.behaviour(this.behaviour!.value as PracticeBehaviour);
      this.behaviour!.blur();
    }, { signal });
    this.item?.addEventListener('change', () => {
      actions.item((this.item!.value || null) as ObjectKind | null);
      this.item!.blur();
    }, { signal });
    for (const [id, action] of [['practice-reset', actions.reset], ['practice-leave', actions.leave]] as const) {
      const button = document.getElementById(id);
      button?.addEventListener('click', () => { button.blur(); action.call(actions); }, { signal });
    }
  }

  show(behaviour: PracticeBehaviour, item: ObjectKind | null, layout: KeyboardLayout, look: string): void {
    document.body.classList.add('practice-active');
    if (this.root) this.root.hidden = false;
    if (this.behaviour && this.behaviour.value !== behaviour) this.behaviour.value = behaviour;
    if (this.item && this.item.value !== (item ?? '')) this.item.value = item ?? '';
    const moves = practiceMoves(layout, look);
    const drawn = JSON.stringify(moves);
    if (!this.moves || drawn === this.shownMoves) return;
    this.shownMoves = drawn;
    this.moves.replaceChildren(...moves.map(move => {
      const row = document.createElement('li');
      for (const [tag, className, text] of [
        ['span', 'practice-move-name', move.name], ['kbd', 'practice-move-keys', move.keys], ['kbd', 'practice-move-pad', move.pad],
      ] as const) {
        const part = document.createElement(tag);
        part.className = className;
        part.textContent = text;
        row.append(part);
      }
      return row;
    }));
  }

  hide(): void {
    document.body.classList.remove('practice-active');
    if (this.root && !this.root.hidden) this.root.hidden = true;
  }

  destroy(): void {
    this.hide();
    this.abort.abort();
  }
}
