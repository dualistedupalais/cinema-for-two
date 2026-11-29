import type { ClientCommand, CommandBase, RoomState } from '../../shared/protocol';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type CommandInput = DistributiveOmit<ClientCommand, keyof CommandBase>;

let counter = 0;

/** §5.2: cmdId dedup ring on the server; baseUserSeq/epoch come from the latest room snapshot. */
export function completeCommand<T extends CommandInput>(cmd: T, room: RoomState | null): T & CommandBase {
  counter += 1;
  const base: CommandBase = {
    cmdId: `${Date.now().toString(36)}-${counter.toString(36)}`,
    baseUserSeq: room?.playback.userSeq ?? 0,
    epoch: room?.playback.epoch ?? 0,
  };
  return { ...cmd, ...base };
}
