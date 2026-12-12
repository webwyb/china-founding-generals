import type { TopicEntry } from '../data/topics'

export interface TopicYearPerson {
  entry: TopicEntry
  milestones: TopicEntry['milestones']
}

export interface TopicYearGroup {
  year: number
  people: TopicYearPerson[]
}

/** Only an explicitly sourced, single-year node belongs to a year comparison.
 * Missing years are not filled from nearby nodes, ages, or narrative text. */
export function groupTopicYears(entries: readonly TopicEntry[]): TopicYearGroup[] {
  const years = new Map<number, TopicYearPerson[]>()
  for (const entry of entries) {
    for (const milestone of entry.milestones) {
      const match = /^([12]\d{3})年$/.exec(milestone.label)
      if (!match || !milestone.sourceUrl || !milestone.text) continue
      const year = Number(match[1])
      const people = years.get(year) || []
      let person = people.find(person => person.entry.id === entry.id)
      if (!person) { person = { entry, milestones: [] }; people.push(person) }
      person.milestones.push(milestone)
      years.set(year, people)
    }
  }
  return Array.from(years, ([year, people]) => ({ year, people })).sort((a, b) => a.year - b.year)
}

export function initialTopicYear(groups: readonly TopicYearGroup[]) {
  return groups.find(group => group.year === 1937)?.year || groups[0]?.year
}
