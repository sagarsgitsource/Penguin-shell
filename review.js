// Spaced repetition: each time you remember a command it waits longer before coming back.
const DAY_MS = 864e5;
const WAITS = [10 * 60e3, DAY_MS, 3 * DAY_MS, 7 * DAY_MS, 16 * DAY_MS, 35 * DAY_MS];
class Review {
  constructor(cards = {}) { this.cards = cards; }
  learn(id, now) { if (!this.cards[id]) this.cards[id] = { step: 0, at: now + WAITS[0] }; }
  grade(id, knew, now) {
    const c = this.cards[id];
    c.step = knew ? Math.min(c.step + 1, WAITS.length - 1) : 0;
    c.at = now + WAITS[c.step];
  }
  due(now) { return Object.keys(this.cards).filter(id => this.cards[id].at <= now).sort((a, b) => this.cards[a].at - this.cards[b].at); }
}
