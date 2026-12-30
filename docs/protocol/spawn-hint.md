# A remote SpawnThread before it is listed

[RW10 G8](../doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md#g8--wake-start-and-stop-from-afar--direct-sminos-maws). A successful answer can reach the caller before the signed listing reaches MAWS. The hint below identifies **which** row to wait for, not who may see it. It grants no right, supplies no session data to another reader and triggers no read, wake or message.

## sminos → the caller’s conversation

For a successful remote start with a cross-machine address, the last line of the `SpawnThread` result is:

```text
[sminos: started OtherMachineRef0000000/9c01d2e3-0000-4000-8000-000000000001]
```

One LF before it, no indentation or trailing words. The machine is the enrolled ref (16–64 letters, digits, underscores or hyphens), the session the full lowercase engine UUID whose first eight digits the answer gave. No hint on acceptance alone, refusal, an uncertain result or a start with no address.

When the call answered with an accepted request instead, sminos sends the result to the caller later. Inside the delivery, immediately after the sminos chat frame, its own reserved line introduces the result. The last two lines end as shown (the middle prose here is shortened):

```text
[sminos chat acme 6d0000ff:1 from caller → @you]
[sminos] SpawnThread
sminos: the thread you started with SpawnThread runs: @acme/9c01d2e3 (session 9c01d2e3 on studio). … [sminos: thread request abcd0123456789ef]
[sminos: started OtherMachineRef0000000/9c01d2e3-0000-4000-8000-000000000001]
```

The 16 hex digits are the request id of the earlier acceptance. The local sminos adds the marker only to its own result addressed to the caller, **after** escaping a sender’s lines beginning with `[sminos] ` by putting a space in front of them. MAWS checks the marker at column zero against the envelope, before trimming. The same words in a peer’s message, model prose, a file or another tool’s result are not a spawn.

## In MAWS

The window uses only the caller’s own loaded conversation. Peers can show the answer’s name and machine under Started, without a control, until its ordinary reader-specific projection lists that exact terminal. It gives up after two minutes from the answer, not the call. Losing a listed peer does not make it pending again. The transcript’s name opens only an independently known session on the exact machine. Neither an alias nor a matching short id suffices. See [whose session it is](whose-session.md).

This is additive text, not a new IPC or RL2 command. An older MAWS can show the extra line; an older sminos emits none, so there is no pending row. A signed, visible peer still opens the ordinary way.
