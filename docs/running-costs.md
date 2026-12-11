# Pahun running costs (estimate, 11 Dec 2026)

Monthly cost at three sizes. Prices are the ones used for Goldook on 11 Dec 2026 (same
providers); confirm on the providers' pages before each upgrade. About ₹93 to the US dollar.

| Item | Price used | 1,000 users | 50,000 users | 1,000,000 users |
| --- | --- | --- | --- | --- |
| Supabase Pro plan | $25 a month (one project in the org) | $25 | $25 | $25 |
| Database server, after the $10 credit | Micro $10, Small $15, Large $110, XL $210 | $0 | $5 (Small) | ~$200 (XL; confirm with the load test) |
| Active users above 100,000 | $0.00325 each | $0 | $0 | ~$1,950 |
| Photo storage above 100 GB | $0.0213 a GB | $0 | $0 | ~$40 |
| Data sent to phones above 250 GB | $0.09 a GB | $0 | $9 | ~$600 |
| Sign-in codes by SMS (MSG91) | ~₹0.20 each; 90-day sessions, ~0.5 a person a month | ~₹100 | ~₹5,000 | ~₹70,000 |
| Emails (alarms, partner replies) | Resend free to 3,000 a month | $0 | $0–20 | $20 |
| AI tidy-up of uploads (staff) | ~1–2 cents an upload; capped 1,000 a day | ~$1 | ~$30 | ~$300 (cap) |
| Push notifications | Expo push service, free | $0 | $0 | $0 |
| Website (GoDaddy), admin (GitHub Pages) | existing plan / free | — | — | — |
| **About a month** | | **₹2,500** | **₹11,000** | **₹3,50,000** |

Not counted: Razorpay's fee (about 2% of each payment, plus Route transfer fees), Shiprocket
(charged per parcel, passed into shipping), the stores (Apple $99 a year, Google $25 once).

**Daily caps that keep costs fixed:** 5 sign-in codes per number and 20,000 a day for the whole
project; 3 partner applications per phone and 10 per internet address a day; 200 AI answers per
staff member and 1,000 a day in all; 3 campaign sends a day and one campaign per person every
3 days; one follower update per artisan every 12 hours. All in `supabase/functions/_shared/limits.ts`.

Sources: https://supabase.com/pricing · https://resend.com/pricing · https://msg91.com/pricing
