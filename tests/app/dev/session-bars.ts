// Shared synthetic weekdays for the isolated Host and standalone chart gallery.
export function sessionBars(observations = false) {
  return Array.from({ length: 140 }, (_, index) => new Date(Date.UTC(2026, 5, 1 + index)))
    .filter(date => date.getUTCDay() > 0 && date.getUTCDay() < 6).slice(0, 90).map((date, index) => {
      const open = 1400 + index * 0.78 + Math.sin(index / 4) * 13;
      const value = open + Math.sin(index / 2) * 9;
      const close = observations ? Math.round(value * 100) / 100 : value;
      return { date: date.toISOString().slice(0, 10), open, close, low: Math.min(open, close) - 6, high: Math.max(open, close) + 6,
        volume: observations && index === 33 ? 0 : 34000 + (index % 13) * 2900, amount: null };
    });
}
