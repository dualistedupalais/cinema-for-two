import { describe, expect, it } from 'vitest';
import {
  PROTOCOL_VERSION,
  SEAT_IDS,
  isSeatId,
  type SeatId,
} from '../src/shared/protocol';

describe('PROTOCOL_VERSION', () => {
  it('равен 1 и является целым числом', () => {
    expect(PROTOCOL_VERSION).toBe(1);
    expect(Number.isInteger(PROTOCOL_VERSION)).toBe(true);
  });

  it('не является строкой (сравнение в hello идёт числами)', () => {
    expect(typeof PROTOCOL_VERSION).toBe('number');
  });
});

describe('SEAT_IDS', () => {
  it('ровно два места в фиксированном порядке A, B', () => {
    expect(SEAT_IDS).toEqual(['A', 'B']);
    expect(SEAT_IDS).toHaveLength(2);
  });

  it('не содержит дублей и пустых значений', () => {
    expect(new Set(SEAT_IDS).size).toBe(SEAT_IDS.length);
    expect(Object.isFrozen(SEAT_IDS)).toBe(true);
    for (const seat of SEAT_IDS) {
      expect(typeof seat).toBe('string');
      expect(seat.length).toBeGreaterThan(0);
    }
  });
});

describe('isSeatId', () => {
  it('принимает оба места из SEAT_IDS', () => {
    for (const seat of SEAT_IDS) {
      expect(isSeatId(seat)).toBe(true);
    }
  });

  it('отклоняет строки вне списка мест', () => {
    for (const value of ['C', 'a', 'b', 'AB', '', ' A', 'A ', 'seat-A', '0']) {
      expect(isSeatId(value)).toBe(false);
    }
  });

  it('отклоняет не-строки', () => {
    for (const value of [null, undefined, 0, 1, true, false, {}, [], ['A'], { seatId: 'A' }]) {
      expect(isSeatId(value)).toBe(false);
    }
  });

  it('сужает тип до SeatId (проверка на этапе tsc strict)', () => {
    const pick = (value: unknown): SeatId | null => (isSeatId(value) ? value : null);

    expect(pick('A')).toBe('A');
    expect(pick('B')).toBe('B');
    expect(pick('C')).toBeNull();
  });

  it('согласован с SEAT_IDS: всё, что проходит проверку, есть в списке', () => {
    const accepted = ['A', 'B', 'C', 'a', '', 'AB'].filter((value) => isSeatId(value));

    expect(accepted).toEqual([...SEAT_IDS]);
  });
});
