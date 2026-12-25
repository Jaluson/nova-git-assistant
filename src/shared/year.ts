const pad = (n: number) => String(n).padStart(2, '0')
/** YYYY-MM-DD as the user's clock shows it. */
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** "Lately", for how often someone or something commits: today and the days before it. */
export const RECENT_DAYS = 30

/** The first day of the activity chart, at midnight: the Monday 52 weeks before this week's. */
export const yearStart = (today: Date) =>
  new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7) - 52 * 7)
