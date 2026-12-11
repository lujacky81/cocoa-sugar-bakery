import { shortLocationName, type Location } from '../lib/catalog.ts'

/** Pickup location buttons. Availability depends on the location, so customers pick it first. */
export default function LocationPicker({
  locations,
  value,
  onChange,
}: {
  locations: Location[]
  value: string | null
  onChange: (id: string) => void
}) {
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">Pickup location</legend>
      <span className="mr-1 text-sm font-semibold">Pickup at:</span>
      {locations.map((loc) => (
        <button
          key={loc.id}
          type="button"
          aria-pressed={value === loc.id}
          onClick={() => onChange(loc.id)}
          className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${
            value === loc.id
              ? 'border-maroon bg-maroon text-cream'
              : 'border-maroon/40 hover:border-maroon'
          }`}
        >
          {shortLocationName(loc.name)}
        </button>
      ))}
    </fieldset>
  )
}
