import { featuredPeople, people, type Rank } from './people'

// A stable selection across five ranks, using existing historical images.
// This entrance to the full catalogue does not rank its subjects.
const ranks: Rank[] = ['元帅', '大将', '上将', '中将', '少将']
const ordered = [...featuredPeople, ...people.filter(person => !featuredPeople.some(featured => featured.id === person.id))]
const selections = ranks.map(rank => ordered.filter(person => person.rank === rank && !person.portraitMissing).slice(0, 6))
export const portraitWallPeople = Array.from({ length: 6 }, (_, index) => selections.map(selection => selection[index])).flat().filter(Boolean)
