import { Text, View } from '@tarojs/components'
import type { Person } from '../data/people'
import { portraitWallPeople } from '../data/portraitWall'
import { personPath } from '../services/personLinks'
import Button from './Button'
import Portrait from './Portrait'
import { openPage } from './Shell'

// Native compilation compatibility; current acceptance scope remains H5.
export default function PortraitWall({ onSelect }: { onSelect: (person: Person) => void }) {
  return <View className='portrait-wall portrait-wall-native'><View className='portrait-wall-native-grid'>{portraitWallPeople.slice(0, 12).map(person => <Button key={person.id} className='portrait-wall-person' href={personPath(person.id)} onClick={() => { onSelect(person); openPage('person', `id=${person.id}`) }}>
    <View className='portrait-wall-frame'><Portrait className='portrait-wall-photo' src={person.portrait} name={person.name} /></View><View className='portrait-wall-label'><Text className='portrait-wall-name serif'>{person.name}</Text><Text className='portrait-wall-rank'>{person.rank}</Text></View>
  </Button>)}</View><Text className='portrait-wall-caption'>人物选辑 · 点击肖像查看档案</Text></View>
}
