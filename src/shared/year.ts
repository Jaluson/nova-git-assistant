/** The first day of the activity chart, at midnight: the Monday 52 weeks before this week's. */
export const yearStart = (today: Date) =>
  new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7) - 52 * 7)
