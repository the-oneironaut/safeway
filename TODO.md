# To do

## Next
- [ ] Moderator alerts: notify when a report goes live or several arrive together, plus a daily summary of unconfirmed ones
- [ ] In-app feedback ("Something wrong with the app?") and automatic crash reports, in a second tab on `/moderate`. Never include location or contacts
- [ ] Rename "Report a problem" to "Report a street problem", and say on it that nobody watches reports live and to call 112
- [ ] Team analytics: trips started, safe arrivals, trips ended early, late and lost-contact alerts, SOS presses and cancellations, reports by type and status, contacts invited and connected, notifications sent and failed, route searches, by day and city. Daily totals only, no user ids, routes or locations

## Data
- [ ] Finish Ahmedabad, Nagpur, Surat, Visakhapatnam, Coimbatore, Bhopal, Patna and Guwahati: `npm run data -- --missing`, then remove their `"soon"` flags in `shared/cities.json`

## Before a public launch
- [ ] Replace the shared free routing and search servers
- [ ] Test alerts on real iPhones and Android phones
- [ ] Automatic WhatsApp messages for SOS and late arrivals, with contacts' consent
- [ ] Phone app build, so location keeps working when the screen locks
- [ ] Decide on the name
