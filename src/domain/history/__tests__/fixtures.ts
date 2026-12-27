import { DiceOutcome } from '../../shared/DiceOutcome'
import { HostSessionId } from '../../shared/HostSessionId'
import { PlayerId } from '../../shared/PlayerId'
import { PlayerName } from '../../shared/PlayerName'
import { RollId } from '../../shared/RollId'
import { RoomId } from '../../shared/RoomId'
import { TrajectoryId } from '../../shared/TrajectoryId'
import type { RollDraft } from '../RollRecord'

export const roomId = RoomId.of('0000000f-0000-4000-8000-000000000001')
export const taroId = PlayerId.of('0000000e-0000-4000-8000-000000000001')
export const hanakoId = PlayerId.of('0000000e-0000-4000-8000-000000000002')

/** ロール ID を番号から作る。 */
export function rollId(n: number): RollId {
  return RollId.of(`0000000c-0000-4000-8000-${n.toString(16).padStart(12, '0')}`)
}

/** テスト用のロール記録の下書き。指定しなかった項目は、たろうが 3, 4 を出した記録になる。 */
export function rollDraft(overrides: Partial<RollDraft> = {}): RollDraft {
  return {
    rollId: rollId(1),
    rolledAt: 1_700_000_000_000,
    playerId: taroId,
    playerName: PlayerName.of('たろう'),
    rolledBy: taroId,
    rolledByName: PlayerName.of('たろう'),
    round: 1,
    replaces: null,
    outcome: DiceOutcome.of([3, 4]),
    methodKind: 'uniform',
    trajectory: { hostSessionId: HostSessionId.of(1), trajectoryId: TrajectoryId.of(1) },
    ...overrides,
  }
}
