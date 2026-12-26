# CardMax 0.2.0 · 2026-12-26

## Input and assumptions

The first sheet must contain Date, Ledger, Type, Amount, Account 1 and Currency. Negative Expense rows in the two configured ledgers are matched to enabled iCost accounts. The AEON account name is now **AEON 5772**. Rows using a different suffix do not match. Transactions are ordered by local date, time and source row. Display sorting never reallocates rewards.

CNY, HKD and other currencies retain the original CN, HK and OVERSEAS tabs. Merchant location and card reward groups can differ from the display tab. HKD is direct. Mainland Pulse and Go use the stated RMB amount under the dual currency convention. Other CNY amounts fall back to an approximate 1:1 conversion when the statement value is missing. Other currencies lacking a positive HKD equivalent are flagged and omitted from totals and limits.

The following optional columns clarify otherwise ambiguous iCost data.

| Column | Meaning |
| --- | --- |
| HKD Amount | Absolute statement equivalent, including MOP and TWD |
| Merchant Country | Issuer location code such as HK, CN, MO, TW, JP or KR |
| Channel | Apple Pay, UnionPay QR, physical, Alipay, WeChat Pay or other recorded payment channel |
| Store Type | physical or online, overriding text heuristics for the store |
| Posted Date | Posting month for Red and posting deadlines for supported promotions. The transaction date is the fallback |
| JD Eligible | yes only for confirmed JD direct binding, self-operated eligible goods and HK/MO delivery |
| Guru Eligible | no to exclude a row, yes to identify otherwise ambiguous physical purchases. Online, wallet and HKD exclusions still apply |

Remark, Merchant, Address and category text supply additional hints. CN Pulse and Go, HK Go and local AEON retain the established mobile assumptions unless a channel is provided. Merchant text cannot determine the actual acquirer code, registration or payment rail. Wallet payments and excluded transactions are left unpriced when the base entitlement is ambiguous. This expense-only model cannot pair later refunds. Import complete periods when checking cross-month totals. Settings are local estimates, never confirmations from an issuer.

## Computation

The source links for each card are in config/rules.json. Base rewards, extra rewards, fee reimbursements, net fees and miles are kept separate. Each cash estimate is gross rewards less net fees. Miles are never assigned an invented cash value. Limits use the applicable period, irrespective of the visible tab. Missing months, unknown FX, per-transaction rounding and late posting can change the final result.

- **Go Diamond** uses monthly extra pools for Q3 and one shared HK$300 equivalent pool for Q4 including participating overseas spending. Q4 registration month and the overseas physical fee offer are independent. The designated merchant bucket has priority over mobile rewards. JD needs explicit eligibility. The monthly ordinary mobile calculation applies outside the registered enhanced programme during H2.
- **HSBC** combines eligible Red and Pulse activity for mainland dining and Travel Guru. The H2 dining start defaults to the start of the previously registered offer. Clear it or set the actual registration date if different. The profile assigns no extra world points by default. Other HSBC cards outside the whitelist are not included.
- **Travel Guru** starts disabled. It uses the supplied active tier and effective dates rather than inferring upgrades. The opening reward belongs to the same tier. GO considers a rolling three-calendar-month period. The transactions contributing to its first successful window are included. The unlocked flag is for an already qualified opening period. Only eligible non-HKD physical transactions count. Stacking is an estimate subject to separate issuer recognition. December 2026 is the last verified month. Recalculate different tier periods separately.
- **Pulse** applies the second-half 2026 mobile spend limit across months. In 2027, only subsequent eligible transactions after the CNY 3,000 monthly threshold count toward the separate bonus. The crossing transaction is excluded. Registration is by day. The 2026 dining offer does not carry over.
- **AEON Purple** has separate dining, transport and AEON store limits. The local activity starting September 2026 extends through February 2027. The August–October cross-border registration does not carry over to November–December. The nearby group includes MOP and TWD. Other overseas spending has its own limit. Foreign physical fee reimbursement has a separate monthly registration and cap.
- **Red** has separate designated and online limits for each posting month. Designated merchants take precedence. The July 15 Korean merchant revision is date sensitive. A transaction is displayed in its purchase month. If posting dates differ from purchase order, partial allocations within the same bucket follow purchase order.
- **Chill World** combines eligible online, foreign and qualified merchant extras into one monthly limit. Physical purchases are aggregated before evaluating the monthly qualification.
- **Mox** uses the selected mode and status for the imported period. Payroll eligibility ends in August 2026. The miles waiver is date limited. Split exports if the actual mode changed.
- **MMPOWER** remains unmapped and disabled. Its optional registration and student exemption are separate. Four categories share a monthly limit.

No unconfirmed renewal is inferred after a configured end date. A missing registration on a new campaign is treated as unknown and the associated extra is omitted. Re-import with complete settings after a change of device.
