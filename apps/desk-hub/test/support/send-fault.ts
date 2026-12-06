// The paths of the suites' seams (test/support/worker-under-test.ts); Node and workerd share them.
/** Where the suites' `Machine` takes an armed send fault. */
export const SEND_FAULT_PATH = '/__test/send-fault';
/** Where the suites' `Machine` takes a shortened heartbeat and lease (`?heartbeatMs=&leaseMs=`, and optionally
 * `&graceMs=`), before its connection opens. */
export const TIMING_PATH = '/__test/timing';
/** Where the suites' `Machine` says which instance it is. */
export const MACHINE_PROBE_PATH = '/__test/probe';
/** Where the suites' `Machine` is terminated: `ctx.abort()`, which ends the instance and its stream unannounced. */
export const MACHINE_ABORT_PATH = '/__test/abort';
/** The reason the suites' `Machine` aborts with. */
export const ABORT_REASON = 'terminated by the suite';
/** Where the suites' `Project` says which instance it is. */
export const PROJECT_LIFE_PATH = '/__test/life';
/** Where the suites' `Project` takes a renewal or close of a lease, as its `Machine` would send one, or a revocation
 * (`forget`), as the Registry would send one. */
export const PROJECT_LEASE_PATH = '/__test/lease';
/** Where the suites' `Project` holds a `hello` at its registration (`{hold: boolean}`), as a slow Registry would. */
export const PROJECT_HOLD_PATH = '/__test/hold';
/** Consume the Project's alarm after ageing command receipts, then inspect its raw receipt table. */
export const PROJECT_RECEIPTS_PATH = '/__test/receipt-alarm';
/** Where the suites' `Project` takes a shorter window for a socket's `visibility` (`{ms}`), before the browser sends it. */
export const PROJECT_VISIBLE_PATH = '/__test/visible-window';
/** Where the suites' `Registry` takes projects straight into its table (`{count, prefix}`), for a grid of any size. */
export const PROJECTS_PATH = '/__test/projects';
/** Where the suites' `Registry` takes a member (`{email, role}`). */
export const MEMBER_PATH = '/__test/member';
/** Where the suites' `Project` says how many calls from machines it took, and how many frames they carried. */
export const PROJECT_CALLS_PATH = '/__test/calls';
/** Where the suites' `Registry` rewrites its org's stored record (`{id, name}`), as a deploy's previous version made it. */
export const ORG_ROW_PATH = '/__test/org-row';
/** Where the suites' `Machine` holds its next send of one frame kind (`?kind=`) until it is released. */
export const SEND_HOLD_PATH = '/__test/send-hold';
/** Where the suites' `Project` lists its `machines` rows (`[{name, generation}]`): the streams it fans out to. */
export const PROJECT_MACHINES_PATH = '/__test/machines';
/** A machine's frames handed to the project as its `Machine` object hands them (`fromMachine`), with the context named. */
export const PROJECT_FRAMES_PATH = '/__test/frames';
/** Where the suites' `Machine` releases a held send: answers `released`, or `none` while no send is held. */
export const SEND_RELEASE_PATH = '/__test/send-release';
/** Where the suites' `Project` holds, or releases, its lookups of the archive machine (`{hold: boolean}`). */
export const PROJECT_ARCHIVE_HOLD_PATH = '/__test/archive-hold';
/** Where the suites' `Project` lists its send queues (`<machine>#<generation>#<lane>`). */
export const PROJECT_QUEUES_PATH = '/__test/queues';
/** Where the suites' `Project` queues a frame for a machine's stream of any generation (`{machine, generation, frame}`),
 * as a reply on a retired stream would be queued. */
export const PROJECT_SEND_PATH = '/__test/send';
/** Where the suites' `Project` says how many pages of a `hello`'s backlog it has read. */
export const PROJECT_BACKLOG_PATH = '/__test/backlog-pages';
/** Where the suites' `Project` is armed to fail its next `forget`, as a failed RPC from the Registry would. */
export const PROJECT_FORGET_FAULT_PATH = '/__test/forget-fault';
/** Where the suites' `Machine` is armed (`?mode=hold`) to hold its next revocation's answer until it is released, as a
 * slow RPC would, (`?mode=lose`) to lose it once the revocation is stored, as an RPC whose answer never came back, or
 * (`?mode=fail`) to fail it before it is applied, as an RPC that never arrived. */
export const REVOKE_FAULT_PATH = '/__test/revoke-fault';
/** Where the suites' `Machine` says whether a revocation's answer is held: `held` or `none`. */
export const REVOKE_HELD_PATH = '/__test/revoke-held';
/** Where the suites' `Machine` releases a held revocation's answer: answers `released`, or `none` while none is held. */
export const REVOKE_RELEASE_PATH = '/__test/revoke-release';
/** Where the suites' `Registry` drops a project's row (`{id}`), as a hub from before machine projects never held one. */
export const UNREGISTER_PATH = '/__test/unregister';
/** Where the suites' `Registry` takes a project's summary report (`{project, report}`), as one delivered late would
 * arrive, and answers the org's directory after it. */
export const REPORT_PATH = '/__test/report';
/** Where the suites' `Registry` drops `live` from its `summaries`, as a registry stored before that column had it; its
 * next construction adds the column again. */
export const SUMMARIES_BEFORE_LIVE_PATH = '/__test/summaries-before-live';
/** Where the suites' `Registry` is armed (`{project}`) to take that project's next summary report as the version before
 * `live` took it: the counts stored without `live`, nothing answered. */
export const SUMMARY_AS_PREVIOUS_PATH = '/__test/summary-as-previous';
/** Where the suites' `Registry` moves times back (`{machines?: [{name, seen?, confirmed?}], key?: {id, expires},
 * enrollment?: {machine, expires}, projects?: [{id, unlisted?, created?}], clearAlarm?}`, all in one step), as an hour, a
 * pending window or a sminos channel's seven days having passed would leave them, schedules its alarm as its own changes
 * do (with `clearAlarm`, deletes it instead), and answers the alarm (`{alarm}`, ms or null). The Registry reads
 * `Date.now()`, and a key's offline time is an hour at least. */
export const BACKDATE_PATH = '/__test/backdate';
/** Where the suites' `Registry` answers its alarm (`{alarm}`, ms or null); a POST of `{clear: true}` deletes it first, and
 * one of `{sweep: true}` then runs its sweep as the alarm would, answering the alarm the sweep left. */
export const ALARM_PATH = '/__test/alarm';
/** Where the suites' `Registry` answers a project row's `unlisted` (`{id}`: `{unlisted}`, an ISO time or null; null for no
 * row): since when no counted projects record has listed a sminos channel's row as known. */
export const UNLISTED_PATH = '/__test/unlisted';
/** Where the suites' `Registry` drops `unlisted` from its `projects`, as a registry stored before that column had it; its
 * next construction adds the column again. */
export const PROJECTS_BEFORE_UNLISTED_PATH = '/__test/projects-before-unlisted';
/** Where the suites' `Registry` is armed (`{hold: n}`) to hold its next `n` passes over sminos channels' rows once each
 * has verified its records, before it applies them, until released (`{release: true}` releases the one held); answers
 * whether one is held and the projects records held now (`{held, records: [{machine, revision}]}`). `{reset: true}`
 * resets the object (`ctx.abort()`) once what it stored is durable, the pass held and every call in flight with it. */
export const PASS_HOLD_PATH = '/__test/pass-hold';
/** Where the suites' `Registry` is armed to hold its next `leave` until it is released, as the Worker would be held
 * between resolving a machine's credential and asking for its revocation. */
export const LEAVE_HOLD_PATH = '/__test/leave-hold';
/** Where the suites' `Registry` takes how long an unfinished offline revocation waits before it is tried again
 * (`{ms}`, or `{ms: null}` for the deployed minute), and wakes its alarm. */
export const OFFLINE_RETRY_PATH = '/__test/offline-retry';
/** Where the suites' `Registry` is armed (`{project, times}`) to throw from its next `times` summary reports of the
 * project, as a project's report to a Registry a code update reset fails (0 disarms); every request there answers
 * `{remaining, calls}` for the project. */
export const SUMMARY_FAULT_PATH = '/__test/summary-fault';
/** Where the suites' `Registry` or `Project` takes how long the first retry of a failed push or report waits (`{ms}`),
 * over the deployed second. */
export const RETRY_BASE_PATH = '/__test/retry-base';
/** Where the suites' `Project` says whether a retry of a failed summary report waits for its time (`{waiting}`). */
export const REPORT_RETRY_PATH = '/__test/report-retry';
/** Where the suites' `Registry` says whether a `leave` is held: `held` or `none`. */
export const LEAVE_HELD_PATH = '/__test/leave-held';
/** Where the suites' `Registry` releases a held `leave`: answers `released`, or `none` while none is held. */
export const LEAVE_RELEASE_PATH = '/__test/leave-release';
/** Where the suites' `Registry` answers its projection of the org state (`{members, devices, machines}`). */
export const PROJECTION_PATH = '/__test/projection';
/** Where the suites' `Project` is armed (`{times, missing?}`) to throw from its next `times` state announcements, as a
 * call to an object a code update reset fails, or (`missing`) as a project on the code before the announcement refuses
 * a method it lacks (0 disarms); every request there answers `{remaining, calls, announced}`: the throws still armed,
 * the calls taken since it was last armed, and the newest version announced to it. */
export const PROJECT_STATE_FAULT_PATH = '/__test/state-fault';
/** Where the suites' `Registry` calls a method no `Project` has, and answers `{lacks, message}`: whether the Registry
 * takes workerd's refusal for a callee on older code. */
export const MISSING_METHOD_PATH = '/__test/missing-method';
/** Where the suites' `Registry` takes a call of one of its RPC methods (`{method, args}`) as an object calling it would
 * (M6's Machine DO, Project), and answers its result: `storeListing`, `storeEndpoint`, `storeProjects`, `notify`,
 * `ownersOf`, `push`, `policies`; with `{concurrent: [{method, args}…]}`, all at once, answering each one's result in
 * order. */
export const REGISTRY_RPC_PATH = '/__test/registry-rpc';
/** Where the suites' `Registry` is armed (`{fail: boolean}`) to throw from every `head()` until disarmed, as an
 * unreachable Registry would answer a `Project` checking a v2 event. */
export const REGISTRY_HEAD_FAULT_PATH = '/__test/head-fault';
/** Where the suites' `Project` moves its clock on by `{ahead}` ms (cumulative), so its cached org state ages within a
 * test, holds its reads of the org-state head (`{hold: true}`) until released (`{hold: false}`), as a stalled Registry
 * would, and bounds those reads by `{readTimeoutMs}`; every request there answers `{reads}`, how many times the project
 * read the org-state head. */
export const PROJECT_STATE_CACHE_PATH = '/__test/state-cache';
/** Where the suites' `Registry` calls one of its methods that take a member (`{call, member, args}`) with the member
 * record given, as the Worker would with one it resolved before a state removed or demoted them; answers the result. */
export const AS_MEMBER_PATH = '/__test/as-member';
/** Where the suites' `Registry` is armed (`{method}`, or `{method: null}` to disarm) to refuse calls of one of its
 * methods as a Registry on the code before the method refuses them (workerd's missing-method error). */
export const LACKS_PATH = '/__test/lacks';
/** Where the suites' `Machine` (a name's) holds its next RL1 generation claim's answer until it is released (O11 M6). */
export const CLAIM_HOLD_PATH = '/__test/claim-hold';
/** Where the suites' `Machine` says whether a claim's answer is held (`held` or `none`). */
export const CLAIM_HELD_PATH = '/__test/claim-held';
/** Where the suites' `Machine` releases a held claim's answer: `released`, or `none` while none is held. */
export const CLAIM_RELEASE_PATH = '/__test/claim-release';
/** Where the suites' `Machine` (a ref's) holds the next endpoint upgrade it is handed, before its relay sees it, until it
 * is released: an upgrade the Worker admitted and forwarded that reaches the ref's object late. */
export const UPGRADE_HOLD_PATH = '/__test/upgrade-hold';
/** Where the suites' `Machine` says whether an upgrade is held (`held` or `none`). */
export const UPGRADE_HELD_PATH = '/__test/upgrade-held';
/** Where the suites' `Machine` releases a held upgrade: `released`, or `none` while none is held. */
export const UPGRADE_RELEASE_PATH = '/__test/upgrade-release';
/** Where the suites' `Machine` (a ref's) is armed to throw from its next `times` calls of a relay method
 * (`{method, times}`), as a call to an object a reset or an overload failed. */
export const RELAY_FAULT_PATH = '/__test/relay-fault';
/** Where the suites' `Machine` (a ref's) is armed (`{method: 'projects'}`, or `{method: null}` to disarm) to refuse
 * `relayProjects` as a ref object of the build before projects records refuses it, and says (GET) how many calls of it
 * it took. */
export const RELAY_PROJECTS_PATH = '/__test/relay-projects';
/** Where the suites' `Registry` is armed to throw from its next `times` reads of a projects page (`{times}`), as a call a
 * reset or an overload failed, each held until released when `hold` is set (`{release: true}` releases the one held), and
 * says how many reads it took and whether one is held. */
export const PROJECT_PAGE_FAULT_PATH = '/__test/project-page-fault';
/** Where the suites' `Registry` is armed (`{arm: true}`) to be reset (`ctx.abort()`) between the next projects record's
 * store and its pushes, once what the store wrote is durable, and says whether it is armed and how many resets it made. */
export const PROJECTS_PUSH_RESET_PATH = '/__test/projects-push-reset';
/** Where the suites' `Machine` (a ref's) says how its relay's projects snapshot stands: none, or the connection it is
 * read for, how many records it holds, and whether a retry's wait is pending. */
export const RELAY_SNAPSHOT_PATH = '/__test/relay-snapshot';
/** Where the suites' `Machine` (a ref's) says its relay's current connection's number (null when none is held). */
export const RELAY_CONN_PATH = '/__test/relay-conn';
/** Where the suites' `Machine` (a name's) grants an RL1 generation claim (`{org, name, ref, client}`) no socket follows: a
 * claim of another credential that never installs. */
export const CLAIM_PATH = '/__test/claim';
/** Where the suites' `Registry` keeps one wrapped copy of the org key as a browser once posted one (`POST /api/org/keys`,
 * gone since O14 M5b), setting the org's key check: what a deployed hub still holds until its purge. */
export const WRAPPED_KEY_SEED_PATH = '/__test/wrapped-key-seed';
/** Where the suites' `Project` answers how many RPC records it keeps (`{rpcs}`; none once DX6 is retired). */
export const PROJECT_RPCS_PATH = '/__test/project-rpcs';
/** Makes a machine's object take every frame no connection holds, as phase 1's stream took them (`phaseOneFrames`). */
export const PHASE_ONE_SINK_PATH = '/__test/phase-one-sink';
/** Where the suites' `Store` answers what it holds and shows, after applying what its clock made due (as every entry
 * does), with its alarm. */
export const STORE_VIEW_PATH = '/__test/store-view';
/** Where the suites' `Store` moves its clock on (`{ms}`, added to what it was moved before). */
export const STORE_CLOCK_PATH = '/__test/store-clock';
/** Where the suites' `Store` runs its alarm as the runtime would, and answers what it holds after. */
export const STORE_ALARM_PATH = '/__test/store-alarm';
/** A call the suites' `Store` holds at its gate until released (store-under-test.ts). */
export type StoreHold = 'link' | 'holds' | 'admit' | 'confirm' | 'delete' | 'purge' | 'waiting';
/** Where the suites' `Store` is armed to hold (`{hold}`) its next call at a gate, says whether one is held there
 * (`{held}`), disarms a gate not yet reached (`{disarm}`), or releases the one held (`{release}`; answers `released`,
 * or `none` while none is held). */
export const STORE_HOLD_PATH = '/__test/store-hold';
/** A request header the suites' Worker reads on a store route: `put` fails its bucket write midway, `get` its read. */
export const BUCKET_FAULT_HEADER = 'x-desk-test-bucket-fault';
/** Where the suites' `Store` is armed to fail its next `bytesHeld` (`held`, as a Worker that died after the bucket's
 * write never sends it), its next deletion from the bucket (`bucket`), its next `waiting` (`waiting`) or its next
 * `reads` (`reads`). */
export const STORE_FAULT_PATH = '/__test/store-fault';
/** Where the suites' `Store` is armed (`{method}`, or `{method: null}` to disarm) to refuse `reads` or `waiting` as a
 * Store on the code before H5 refuses them (workerd's missing-method error). */
export const STORE_LACKS_PATH = '/__test/store-lacks';
/** Where the suites' `Machine` (a ref's) is armed (`{before: true}`, or false to disarm) to take each endpoint upgrade
 * as a Worker of before H5 forwards one: on the bare `https://machine/socket`, the caller's headers copied through, one
 * of them claiming what the Worker reads. */
export const RELAY_WORKER_BEFORE_PATH = '/__test/relay-worker-before';
/** The header a caller sends claiming what the Worker reads, which a relay must not take for the Worker's word. */
export const CLAIMED_READS_HEADER = 'x-desk-reads';
/** Where the suites' `Store` is told to purge, as the Registry does a day after its machine left. */
export const STORE_PURGE_PATH = '/__test/store-purge';
/** Where the suites' `Registry` answers the machines the store served and the purges it owes. */
export const STORE_OWED_PATH = '/__test/store-owed';
/** Where the suites' `Registry` counts the store's judgements under the head and holds one: `{ hold: n }` counts from
 * zero and holds the n-th from now (0: none), `{ release: true }` lets it go; every call answers `{ judged, held }`. */
export const STORE_JUDGE_PATH = '/__test/store-judge';
/** Where the suites' `Registry` moves on the clock an arriving press is held to the present by (`{ms}`, added to what
 * it was moved before). */
export const STORE_PRESS_CLOCK_PATH = '/__test/store-press-clock';
/** Where the suites' `Registry` holds its next store pushes once they are made ready and before they are judged for
 * sending: `{ hold: true }` arms it, `{ release: true }` lets them go; every call answers `{ held }`. */
export const STORE_PUSH_HOLD_PATH = '/__test/store-push-hold';
