import { type StyleValue, computed, nextTick, onScopeDispose, shallowRef, watch } from 'vue'

/** 並べ替える行の、一覧の上端からの位置（ドラッグを始めたときに測る）。 */
export type RowBox = { readonly top: number; readonly height: number }

/** `from` 番目を `to` 番目に動かした並び。 */
export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const rest = items.filter((_, index) => index !== from)
  rest.splice(to, 0, ...items.slice(from, from + 1))

  return rest
}

/** `from` 番目の行を `offset` だけ動かしたときに入る位置。ほかの行の中央を越えたら入れ替わる。 */
export function dropIndex(rows: readonly RowBox[], from: number, offset: number): number {
  const dragged = rows[from]!
  const top = dragged.top + offset
  const bottom = top + dragged.height
  const middle = (row: RowBox) => row.top + row.height / 2
  const passedAbove = rows.slice(0, from).filter((row) => top < middle(row)).length
  const passedBelow = rows.slice(from + 1).filter((row) => bottom > middle(row)).length

  return from - passedAbove + passedBelow
}

/**
 * 縦の一覧を、つまみのドラッグか上下キーで並び替える。マウスでもタッチでも動くように Pointer Events を使う。
 *
 * ドラッグ中は要素の順を変えず、`transform` でずらして見せる（つまみの要素を動かすと、ポインターの捕捉が外れるため）。
 * 離したときに、変わっていれば新しい並びを `commit` に渡す。途中で一覧の顔ぶれや順が変わったら、やめて元に戻す。
 */
export function useDragSort<T extends string>(ids: () => readonly T[], commit: (ids: T[]) => void) {
  type Drag = {
    readonly id: T
    readonly pointerId: number
    readonly from: number
    readonly list: HTMLElement
    readonly rows: readonly RowBox[]
    /** 始めたときのポインターの、一覧の上端からの位置。 */
    readonly startY: number
    readonly offset: number
  }
  const drag = shallowRef<Drag | null>(null)
  const draggingId = computed(() => drag.value?.id ?? null)

  function cancel(): void {
    drag.value = null
  }

  watch(() => ids().join(), cancel, { flush: 'sync' })
  onScopeDispose(cancel)

  function start(event: PointerEvent, id: T): void {
    const handle = event.currentTarget as HTMLElement
    const list = handle.closest<HTMLElement>('ul, ol')
    const from = ids().indexOf(id)
    if (event.button !== 0 || drag.value !== null || list === null || from < 0) {
      return
    }
    const listTop = list.getBoundingClientRect().top
    const rows = Array.from(list.children, (row) => {
      const { top, height } = row.getBoundingClientRect()
      return { top: top - listTop, height }
    })
    handle.setPointerCapture(event.pointerId)
    drag.value = {
      id,
      pointerId: event.pointerId,
      from,
      list,
      rows,
      startY: event.clientY - listTop,
      offset: 0,
    }
  }

  function move(event: PointerEvent): void {
    const current = drag.value
    if (current === null || current.pointerId !== event.pointerId) {
      return
    }
    const { rows, from, list } = current
    const row = rows[from]!
    const last = rows[rows.length - 1]!
    // 一覧の上端から測るので、途中でスクロールしてもずれない。一覧の外には出さない
    const offset = event.clientY - list.getBoundingClientRect().top - current.startY
    const min = rows[0]!.top - row.top
    const max = last.top + last.height - row.height - row.top
    drag.value = { ...current, offset: Math.min(max, Math.max(min, offset)) }
    // 一覧が長くてはみ出すときは、つまんだ行が見えるようにスクロールする
    void nextTick(() => {
      if (drag.value !== null) {
        list.children[from]?.scrollIntoView({ block: 'nearest' })
      }
    })
  }

  function end(event: PointerEvent): void {
    const current = drag.value
    if (current === null || current.pointerId !== event.pointerId) {
      return
    }
    const to = dropIndex(current.rows, current.from, current.offset)
    cancel()
    if (to !== current.from) {
      commit(moved(ids(), current.from, to))
    }
  }

  /** 上下キーで1つ動かす。 */
  async function onKeydown(event: KeyboardEvent, id: T): Promise<void> {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    if (step === 0 || drag.value !== null) {
      return
    }
    event.preventDefault()
    const handle = event.currentTarget as HTMLElement
    const from = ids().indexOf(id)
    const to = from + step
    if (from < 0 || to < 0 || to >= ids().length) {
      return
    }
    commit(moved(ids(), from, to))
    // 要素が動くとフォーカスが外れるので、続けて動かせるように戻す
    await nextTick()
    handle.focus()
  }

  /** 行をずらして見せるスタイル。つまんだ行はポインターに付いて動き、越えられた行は場所を空ける。 */
  function rowStyle(index: number): StyleValue {
    const current = drag.value
    if (current === null) {
      return undefined
    }
    const { rows, from, offset } = current
    const to = dropIndex(rows, from, offset)
    const { height } = rows[from]!
    let y = 0
    if (index === from) {
      y = offset
    } else if (index > from && index <= to) {
      y = -height
    } else if (index < from && index >= to) {
      y = height
    }

    return { transform: `translateY(${y}px)` }
  }

  return { draggingId, start, move, end, cancel, onKeydown, rowStyle }
}
