import { describe, expect, it } from 'vitest';
import { capsuleAt, CapsuleWatcher } from '../src/client/app/capsules';
import type { Moment, SeatId } from '../src/shared/protocol';

const A = 'A' as unknown as SeatId;
const B = 'B' as unknown as SeatId;

/** Minimal Moment: only the fields capsuleAt reads are present (§20 №17). */
function m(id: string, pos: number, by: SeatId = B, seenBy: SeatId[] = []): Moment {
  return { id, pos, by, seenBy, emoji: '😂' } as unknown as Moment;
}

interface Step {
  now: number;
  pos: number;
  moments: Moment[];
}

function play(steps: Step[]): Array<ReturnType<CapsuleWatcher['observe']>> {
  const watcher = new CapsuleWatcher();
  return steps.map(({ now, pos, moments }) => watcher.observe(moments, A, pos, now));
}

describe('capsules (§20 №17)', () => {
  describe('capsuleAt', () => {
    it('17: пустой список → null', () => {
      expect(capsuleAt([], A, 12.5)).toBeNull();
    });

    it('17: ближайший момент партнёра в окне ±1.0 с', () => {
      const moments = [m('far', 13.2), m('near', 12.8), m('middle', 12.0)];
      expect(capsuleAt(moments, A, 12.5)).toEqual({ id: 'near', emoji: '😂', pos: 12.8, by: B });
    });

    it('17: ровно 1.0 с не подходит с обеих сторон', () => {
      const moments = [m('left', 11.5), m('right', 13.5)];
      expect(capsuleAt(moments, A, 12.5)).toBeNull();
    });

    it('17: 0.999 с подходит, 1.001 с — нет', () => {
      expect(capsuleAt([m('in', 12.5 - 0.999)], A, 12.5)?.id).toBe('in');
      expect(capsuleAt([m('out', 12.5 + 1.001)], A, 12.5)).toBeNull();
    });

    it('17: свои моменты исключаются, даже очень близкие', () => {
      expect(capsuleAt([m('own', 12.5, A)], A, 12.5)).toBeNull();
    });

    it('17: уже виденные мной моменты исключаются', () => {
      expect(capsuleAt([m('seen', 12.5, B, [A])], A, 12.5)).toBeNull();
    });

    it('17: seenBy другого места не скрывает момент', () => {
      expect(capsuleAt([m('other-seen', 12.5, B, [B])], A, 12.5)?.id).toBe('other-seen');
    });

    it('17: ближайший выбирается среди подходящих, а не первый в списке', () => {
      const moments = [m('first', 12.0), m('second', 12.9), m('third', 12.6)];
      expect(capsuleAt(moments, A, 12.5)?.id).toBe('third');
    });

    it('17: NaN и ±Infinity позиций игнорируются', () => {
      const moments = [
        m('nan-pos', NaN),
        m('pos-inf', Number.POSITIVE_INFINITY),
        m('neg-inf', Number.NEGATIVE_INFINITY),
      ];
      expect(capsuleAt(moments, A, NaN)).toBeNull();
      expect(capsuleAt(moments, A, Number.POSITIVE_INFINITY)).toBeNull();
      expect(capsuleAt(moments, A, 0)).toBeNull();
      expect(capsuleAt([m('good', 10)], A, NaN)).toBeNull();
    });

    it('17: отрицательные позиции и нуль работают по той же границе', () => {
      expect(capsuleAt([m('zero', 0)], A, -0.5)?.id).toBe('zero');
      expect(capsuleAt([m('zero', 0)], A, -1)).toBeNull();
    });

    it('17: входы не мутируются и результат не связан с moment', () => {
      const moments = [m('m1', 12.5)];
      const before = JSON.stringify(moments);
      const capsule = capsuleAt(moments, A, 12.5);
      expect(JSON.stringify(moments)).toBe(before);
      if (!capsule) throw new Error('capsule expected');
      capsule.emoji = ' mutated ';
      capsule.pos = -1;
      expect(moments[0]?.emoji).toBe('😂');
      expect(moments[0]?.pos).toBe(12.5);
    });
  });

  describe('CapsuleWatcher.observe', () => {
    it('17: один id показывается один раз', () => {
      const moments = [m('m1', 10)];
      const steps: Step[] = [
        { now: 0, pos: 10, moments },
        { now: 5_000, pos: 10, moments },
      ];
      expect(play(steps)).toEqual([
        { id: 'm1', emoji: '😂', pos: 10, by: B },
        null,
      ]);
    });

    it('17: не чаще одного за 5000 мс: 4999 → null, ровно 5000 → можно', () => {
      const first = [m('m1', 10)];
      const second = [m('m2', 20)];
      const steps: Step[] = [
        { now: 1_000, pos: 10, moments: first },
        { now: 5_999, pos: 20, moments: second },
        { now: 6_000, pos: 20, moments: second },
      ];
      expect(play(steps).map((capsule) => capsule?.id ?? null)).toEqual(['m1', null, 'm2']);
    });

    it('17: throttle сохраняется, если последующие вызовы вернули null', () => {
      const visible = [m('m2', 20)];
      const steps: Step[] = [
        { now: 0, pos: 10, moments: [m('m1', 10)] },
        { now: 4_000, pos: 10, moments: [] },
        { now: 4_000, pos: 20, moments: visible },
        { now: 4_999, pos: 20, moments: visible },
        { now: 5_000, pos: 20, moments: visible },
      ];
      expect(play(steps).map((capsule) => capsule?.id ?? null)).toEqual(['m1', null, null, null, 'm2']);
    });

    it('17: свои и уже виденные моменты не срабатывают и не запускают throttle', () => {
      const partner = [m('m1', 10)];
      const steps: Step[] = [
        { now: 0, pos: 10, moments: [m('own', 10, A)] },
        { now: 0, pos: 10, moments: [m('seen', 10, B, [A])] },
        { now: 0, pos: 10, moments: [] },
        { now: 0, pos: 10, moments: partner },
      ];
      expect(play(steps).map((capsule) => capsule?.id ?? null)).toEqual([null, null, null, 'm1']);
    });

    it('17: момент на расстоянии ровно 1.0 с не срабатывает', () => {
      const steps: Step[] = [
        { now: 0, pos: 10, moments: [m('edge', 11)] },
        { now: 0, pos: 10, moments: [m('inside', 10.999)] },
      ];
      expect(play(steps).map((capsule) => capsule?.id ?? null)).toEqual([null, 'inside']);
    });

    it('17: повторные прогоны той же последовательности детерминированы', () => {
      const moments = [m('m1', 10), m('m2', 20)];
      const steps: Step[] = [
        { now: 0, pos: 10, moments },
        { now: 1_000, pos: 20, moments },
        { now: 5_000, pos: 20, moments },
        { now: 10_000, pos: 10, moments },
      ];
      expect(play(steps)).toEqual(play(steps));
    });

    it('17: время задаётся явным параметром now, не Date.now', () => {
      const moments = [m('m1', 10), m('m2', 20)];
      const steps: Step[] = [
        { now: 100_000, pos: 10, moments },
        { now: 104_999, pos: 20, moments },
        { now: 105_000, pos: 20, moments },
      ];
      expect(play(steps).map((capsule) => capsule?.id ?? null)).toEqual(['m1', null, 'm2']);
    });

    it('17: observe не мутирует moments', () => {
      const moments = [m('m1', 10), m('m2', 20)];
      const before = JSON.stringify(moments);
      const watcher = new CapsuleWatcher();
      watcher.observe(moments, A, 10, 0);
      watcher.observe(moments, A, 20, 5_000);
      expect(JSON.stringify(moments)).toBe(before);
    });
  });
});
