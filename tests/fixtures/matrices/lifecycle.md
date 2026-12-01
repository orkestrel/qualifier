# Lifecycle

How a `Qualifier` instance transitions across `active` and `destroyed` states when `qualify`, `validate`, and `destroy` are invoked.

## Reading

- Each row matches one `(from, event)` pair and concludes `to` and `outcome`.
- `active` is the initial state after `createQualifier()` or `new Qualifier()`.
- `destroyed` is the terminal absorbing state entered after `destroy()`.
- `state` is `holds` when the current implementation satisfies the transition.

## Axes

| column  | part      | from                                                                   |
| ------- | --------- | ---------------------------------------------------------------------- |
| from    | condition | Prior `Qualifier` lifecycle state (`active`, `destroyed`)              |
| event   | condition | Invoked `QualifierInterface` method (`qualify`, `validate`, `destroy`) |
| to      | outcome   | Resulting `Qualifier` lifecycle state (`active`, `destroyed`)          |
| outcome | outcome   | Call result (`result`, `validation`, `destroyed`, `refused`)           |

## Transitions

| id          | from      | event    | to        | outcome    | why                                                                                     | state | today |
| ----------- | --------- | -------- | --------- | ---------- | --------------------------------------------------------------------------------------- | ----- | ----- |
| lifecycle-1 | active    | qualify  | active    | result     | Qualifying while active returns a frozen QualificationResult and stays active.          | holds |       |
| lifecycle-2 | active    | validate | active    | validation | Validating while active returns a ReasonValidationResult and stays active.              | holds |       |
| lifecycle-3 | active    | destroy  | destroyed | destroyed  | Destroying an active qualifier emits destroy once and transitions to destroyed.         | holds |       |
| lifecycle-4 | destroyed | qualify  | destroyed | refused    | Qualifying after destroy throws QualifierError with code DESTROYED and stays destroyed. | holds |       |
| lifecycle-5 | destroyed | validate | destroyed | refused    | Validating after destroy throws QualifierError with code DESTROYED and stays destroyed. | holds |       |
| lifecycle-6 | destroyed | destroy  | destroyed | destroyed  | Destroying again after destroy is idempotent and stays destroyed.                       | holds |       |
