// LG TVs from 2022 to 2024 run browsers as old as Chromium 87.
if (!Object.hasOwn)
  Object.hasOwn = (value: object, name: PropertyKey) =>
    Object.prototype.hasOwnProperty.call(value, name)
if (!Array.prototype.toSorted)
  Object.defineProperty(Array.prototype, 'toSorted', {
    value(this: unknown[], compare?: (a: unknown, b: unknown) => number) {
      return this.slice().sort(compare)
    },
  })
