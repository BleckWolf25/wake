/**
 * @file ringBuffer.ts
 *
 * @version 1.0.1
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Fixed-capacity circular ring buffer for zero-jitter event ingestion.
 *
 * @description
 * Stores incoming editor and terminal telemetry items in a pre-allocated slot array so
 * keystroke listeners execute in constant time and RSS remains strictly bounded.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- TYPES
/**
 * Represents the public interface of a bounded FIFO circular ring buffer.
 */
export interface RingBuffer<T> {
  push: (item: T) => void;
  drain: () => T[];
  peekAll: () => T[];
  size: () => number;
  droppedCount: () => number;
  clear: () => void;
}

// ---------- PUBLIC METHODS
export function createRingBuffer<T>(capacity: number): RingBuffer<T> {
  const safeCapacity = Math.max(1, Math.floor(capacity));
  const slots: Array<T | undefined> = Array.from<T | undefined>({ length: safeCapacity });
  let head = 0;
  let count = 0;
  let dropped = 0;

  function push(item: T): void {
    if (count === safeCapacity) {
      slots[head] = item;
      head = (head + 1) % safeCapacity;
      dropped += 1;
      return;
    }
    slots[(head + count) % safeCapacity] = item;
    count += 1;
  }

  function peekAll(): T[] {
    const result: T[] = [];
    for (let i = 0; i < count; i += 1) {
      const value = slots[(head + i) % safeCapacity];
      if (value !== undefined) result.push(value);
    }
    return result;
  }

  function clear(): void {
    slots.fill(undefined);
    head = 0;
    count = 0;
  }

  function drain(): T[] {
    const items = peekAll();
    clear();
    return items;
  }

  return {
    push,
    drain,
    peekAll,
    size: () => count,
    droppedCount: () => dropped,
    clear
  };
}
