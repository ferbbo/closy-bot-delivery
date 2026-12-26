import { Clock } from './clock.js';

/** A clock that only moves when it is told to. */
export class FakeClock extends Clock {
  private time = 0;

  constructor(start: Date | string) {
    super();
    this.set(start);
  }

  now(): Date {
    return new Date(this.time);
  }

  set(time: Date | string): void {
    const value = new Date(time).getTime();
    if (Number.isNaN(value)) {
      throw new Error('Hora inválida para el reloj falso');
    }
    this.time = value;
  }

  advance(milliseconds: number): void {
    this.set(new Date(this.time + milliseconds));
  }
}
