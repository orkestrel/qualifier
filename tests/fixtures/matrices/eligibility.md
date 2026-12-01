# Eligibility

What global eligibility, scoped eligibility, and pass-continuation verdict a qualification pass produces across door admission, pass status, ruling scope, rule state, and ruling effect.

## Reading

- Each row concludes `eligibility`, `scoped`, and `continues` from one evaluated qualification pass.
- `door` is `admitted` when the subject passes the definition shape door (or no shape is declared), and `refused` when the door rejects the subject before any pass runs.
- `passStatus` is `settled` when the pass runs without faults or refusals, `faulted` when an unread input leaves faults with no refusal, and `refused` when the pass emits a refusal or malformed answer.
- `rulingScope` is `global` for an unscoped ruling, `scoped` for a named-scope ruling, and `absent` when no ruling attaches to the pass.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column       | part      | from                                                                                               |
| ------------ | --------- | -------------------------------------------------------------------------------------------------- |
| door         | condition | `SubjectDoor.admit` admission status (`admitted`, `refused`)                                       |
| passStatus   | condition | Pass execution outcome (`settled`, `faulted`, `refused`)                                           |
| rulingScope  | condition | Authored ruling `scope` presence (`global`, `scoped`, `absent`)                                    |
| ruleState    | condition | Resolved `Finding.state` (`met`, `unmet`, `unread`, `absent`)                                      |
| rulingEffect | condition | Authored `Ruling.effect` (`restriction`, `referral`, `condition`, `absent`)                        |
| eligibility  | outcome   | `QualificationResult.eligibility` (`eligible`, `referral`, `ineligible`)                           |
| scoped       | outcome   | Named scope value in `QualificationResult.scopes` (`eligible`, `referral`, `ineligible`, `absent`) |
| continues    | outcome   | Whether a subsequent pass executes (`yes`, `no`)                                                   |

## Rules

| id             | door     | passStatus | rulingScope | ruleState       | rulingEffect          | eligibility | scoped     | continues | why                                                                                                       | state | today |
| -------------- | -------- | ---------- | ----------- | --------------- | --------------------- | ----------- | ---------- | --------- | --------------------------------------------------------------------------------------------------------- | ----- | ----- |
| eligibility-1  | refused  |            |             |                 |                       | referral    | absent     | no        | A door refusal fails closed to referral before any pass executes.                                         | holds |       |
| eligibility-2  | admitted | refused    |             |                 |                       | referral    | absent     | no        | A refused or malformed pass halts the run and fails closed to referral.                                   | holds |       |
| eligibility-3  | admitted | settled    | absent      | absent          | absent                | eligible    | absent     | yes       | A settled pass with no rulings leaves global eligibility eligible and continues.                          | holds |       |
| eligibility-4  | admitted | faulted    | absent      | absent          | absent                | referral    | absent     | yes       | A faulted pass with no rulings fails closed to referral while allowing later passes.                      | holds |       |
| eligibility-5  | admitted | settled    | global      | unmet           |                       | eligible    | absent     | yes       | An unmet global ruling imposes no restriction or referral.                                                | holds |       |
| eligibility-6  | admitted | settled    | global      | met             | condition             | eligible    | absent     | yes       | A met global condition keeps eligibility eligible and continues.                                          | holds |       |
| eligibility-7  | admitted | settled    | global      | met             | referral              | referral    | absent     | yes       | A met global referral raises eligibility to referral and continues.                                       | holds |       |
| eligibility-8  | admitted | settled    | global      | met             | restriction           | ineligible  | absent     | no        | A met global restriction makes eligibility ineligible and halts further passes.                           | holds |       |
| eligibility-9  | admitted | settled    | scoped      | unmet           |                       | eligible    | absent     | yes       | An unmet scoped ruling leaves the scope absent and global eligibility eligible.                           | holds |       |
| eligibility-10 | admitted | settled    | scoped      | met             | condition             | eligible    | eligible   | yes       | A met scoped condition marks that scope eligible while global remains eligible.                           | holds |       |
| eligibility-11 | admitted | settled    | scoped      | met             | referral              | eligible    | referral   | yes       | A met scoped referral marks only that scope referral while global remains eligible.                       | holds |       |
| eligibility-12 | admitted | settled    | scoped      | met             | restriction           | eligible    | ineligible | yes       | A met scoped restriction marks only that scope ineligible and continues.                                  | holds |       |
| eligibility-13 | admitted | faulted    | global      | unmet \| unread |                       | referral    | absent     | yes       | A faulted pass fails closed to referral when no met global restriction fires and continues.               | holds |       |
| eligibility-14 | admitted | faulted    | global      | met             | condition \| referral | referral    | absent     | yes       | A faulted pass remains referral when a met global condition or referral fires and continues.              | holds |       |
| eligibility-15 | admitted | faulted    | global      | met             | restriction           | ineligible  | absent     | no        | A met global restriction outranks a pass fault to ineligible and halts further passes.                    | holds |       |
| eligibility-16 | admitted | faulted    | scoped      | unmet \| unread |                       | referral    | absent     | yes       | A faulted pass with an unmet or unread scoped ruling fails closed globally with no scope entry.           | holds |       |
| eligibility-17 | admitted | faulted    | scoped      | met             | condition             | referral    | eligible   | yes       | A met scoped condition records its scope as eligible while the fault keeps global referral.               | holds |       |
| eligibility-18 | admitted | faulted    | scoped      | met             | referral              | referral    | referral   | yes       | A met scoped referral records its scope as referral while the fault keeps global referral.                | holds |       |
| eligibility-19 | admitted | faulted    | scoped      | met             | restriction           | referral    | ineligible | yes       | A met scoped restriction marks that scope ineligible while the fault keeps global referral and continues. | holds |       |
