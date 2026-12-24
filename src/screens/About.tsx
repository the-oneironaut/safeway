import { FACTOR_LABELS, WEIGHTS, type Factor } from '../../shared/score.ts'
import { Sheet } from '../ui/bits.tsx'

export function About({ onClose }: { onClose: () => void }) {
  return <Sheet title="How Safeway works" onClose={onClose}>
    <h3>The night score</h3>
    <p>Each route is scored out of 100 on what’s likely to be around you, at the time you’d pass it. It measures activity and access to help. It can’t measure crime or promise that a street is safe, so trust your instincts over the number.</p>
    <table><thead><tr><th>Points for</th><th>Walk</th><th>Bike</th><th>Cab</th></tr></thead><tbody>
      {(Object.keys(FACTOR_LABELS) as Factor[]).map(f => <tr key={f}><td>{FACTOR_LABELS[f]}</td><td>{WEIGHTS.walk[f] || '–'}</td><td>{WEIGHTS.two[f]}</td><td>{WEIGHTS.car[f]}</td></tr>)}
    </tbody></table>
    <p>Reports confirmed by at least two devices, or by a moderator, take away up to 20 points.</p>
    <h3>Open, or usually open</h3>
    <p>“Listed open” means the map has opening hours for that place. Most places in India don’t have hours listed, so Safeway uses typical hours for that kind of place, calls it “usually open” and counts it half.</p>
    <h3>What it doesn’t know</h3>
    <p>Places, cameras and roads come from OpenStreetMap volunteers. Busy streets can look empty if nobody has mapped them, and mapped cameras may not be working. Street lighting is only known from reports. Travel times allow for typical traffic, not live traffic.</p>
    <h3>Sharing a trip</h3>
    <p>Anyone with the link can see your live location until the trip ends, so send it only to people you trust. Keep Safeway open and your screen on: phones stop web apps from reading location in the background. If your location goes quiet for 10 minutes, or you’re 10 minutes late, people who turned on alerts are told.</p>
    <h3>Your contacts</h3>
    <p>An invite connects one phone to you. Connected people are told about the trips you share with them, and about every SOS, even outside a trip. They can’t see you at any other time. Remove someone in settings and they stop getting anything straight away.</p>
    <h3>Your privacy</h3>
    <p>There’s no account. Phone numbers, saved places and searches stay on your phone. For connected contacts, our server keeps your name as you typed it and their browser’s notification address. Place names and points you search are passed to the map services through our server, without your identity. If they don’t answer our server, your phone asks them directly, and they can see its internet address. Trips are deleted a day after they end. Reports store only a type, a rounded location and the day, plus a scrambled device code that stops double counting. They’re deleted after 90 days.</p>
    <p>We keep daily totals, such as how many trips were started or arrived safely in each city. They hold no names, ids, places or times. Once a day the app says it was opened, without saying by whom.</p>
    <p>If the app crashes, it sends us the error, app version and browser type. Links, locations and numbers are stripped out first. Crashes and messages to the team are also deleted after 90 days.</p>
    <h3>Credits</h3>
    <p>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>. Tiles by OpenFreeMap, routing by Valhalla on FOSSGIS servers, search by Photon.</p>
  </Sheet>
}
