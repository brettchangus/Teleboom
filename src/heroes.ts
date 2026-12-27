// The pictures people can pick for their account, in public/heroes.
export const heroes = {
  superhero: 'Superhero',
  detective: 'Detective',
  'space-captain': 'Space captain',
  knight: 'Knight',
  ninja: 'Ninja',
  wizard: 'Wizard',
  robot: 'Robot',
  sheriff: 'Sheriff',
  spy: 'Spy',
  'dragon-rider': 'Dragon rider',
}
export type Hero = keyof typeof heroes
export const isHero = (value: unknown): value is Hero =>
  typeof value === 'string' && Object.hasOwn(heroes, value)

export const maxName = 30
export const firstName = (name: unknown) =>
  typeof name === 'string' ? name.trim().split(/\s+/)[0].slice(0, maxName) : ''
