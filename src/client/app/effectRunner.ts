import type { ClientMessage, RoomState } from '../../shared/protocol';
import type { ReconcileEffect } from '../sync/reconcileState';
import type { PlayerAdapter } from '../player/PlayerAdapter';
import { completeCommand } from './commands';
import { buildReport } from './reports';

export interface EffectContext {
  adapter: PlayerAdapter;
  room: RoomState | null;
  loadSignal: AbortSignal;
  send: (msg: ClientMessage) => void;
  onHint: (text: string) => void;
  schedulePlayAt: (at: number, call: () => void) => void;
}

/** §0.3: only this runner touches the adapter; the reconciler stays pure. */
export function runEffects(effects: readonly ReconcileEffect[], ctx: EffectContext): void {
  for (const effect of effects) {
    switch (effect.kind) {
      case 'load':
        void ctx.adapter.load(effect.media, effect.startPos, ctx.loadSignal);
        break;
      case 'playAt':
        ctx.schedulePlayAt(effect.at, () => void ctx.adapter.play());
        break;
      case 'pause':
        void ctx.adapter.pause();
        break;
      case 'seek':
        void ctx.adapter.seek(effect.sec);
        break;
      case 'setRate':
        void ctx.adapter.setRate(effect.rate);
        break;
      case 'command':
        ctx.send(completeCommand(effect.cmd, ctx.room));
        break;
      case 'report':
        ctx.send(buildReport(effect.fields));
        break;
      case 'hint':
        ctx.onHint(effect.text);
        break;
    }
  }
}
