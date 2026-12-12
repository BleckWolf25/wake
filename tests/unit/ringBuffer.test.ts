/**
 * @file ringBuffer.test.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Unit tests for circular ring buffer capacity, FIFO draining, and overwrite counts.
 *
 * @description
 * Validates bounded slot storage, FIFO order preservation across wrap-around writes, and
 * dropped item counting for the fixed-capacity telemetry ring buffer.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { describe, expect, it } from 'vitest';
import { createRingBuffer } from '@/core/ringBuffer';

// ---------- TEST SUITE
describe('ringBuffer', () => {
  describe('createRingBuffer', () => {
    it('drains inserted items in fifo order and resets size to zero', () => {
      const buffer = createRingBuffer<number>(4);

      buffer.push(10);
      buffer.push(20);
      buffer.push(30);
      const drained = buffer.drain();

      expect(drained).toEqual([10, 20, 30]);
      expect(buffer.size()).toBe(0);
    });

    it('overwrites oldest entries and tracks dropped count when capacity is exceeded', () => {
      const buffer = createRingBuffer<string>(3);

      buffer.push('a');
      buffer.push('b');
      buffer.push('c');
      buffer.push('d');
      buffer.push('e');

      expect(buffer.size()).toBe(3);
      expect(buffer.droppedCount()).toBe(2);
      expect(buffer.drain()).toEqual(['c', 'd', 'e']);
    });
  });
});
