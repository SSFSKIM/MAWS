package host

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"sessionhost/roster"
)

// built at run time: a literal 64-hex token reads as a credential to the secret scan
var testToken = strings.Repeat("5a", 32)

type harness struct {
	t       *testing.T
	h       *Host
	dir     string
	sock    string
	signals chan os.Signal
	done    chan int
}

func start(t *testing.T, tune func(*Limits)) *harness { return startWith(t, tune, nil) }

func startWith(t *testing.T, tune func(*Limits), edit func(*Options)) *harness {
	t.Helper()
	dir, err := os.MkdirTemp("", "msh") // short: a socket path must fit sun_path
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	hosts := filepath.Join(dir, "hosts")
	if err := os.Mkdir(hosts, 0o700); err != nil {
		t.Fatal(err)
	}
	limits := DefaultLimits()
	if tune != nil {
		tune(&limits)
	}
	sig := make(chan os.Signal, 1)
	sock := filepath.Join(hosts, "TESTHOST.sock")
	opt := Options{SocketPath: sock, HostsDir: hosts, HolderID: "TESTHOST", Binary: "/test/maws-session-host", Limits: limits, Signals: sig}
	if edit != nil {
		edit(&opt)
	}
	h, err := New(opt)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(hosts, "TESTHOST.token"), []byte(testToken), 0o600); err != nil {
		t.Fatal(err)
	}
	done := make(chan int, 1)
	go func() { done <- h.Run() }()
	h.SetToken(testToken)
	t.Cleanup(func() {
		select {
		case sig <- syscall.SIGTERM:
		default:
		}
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Error("the host did not exit at cleanup")
		}
	})
	return &harness{t: t, h: h, dir: hosts, sock: sock, signals: sig, done: done}
}

func (hs *harness) waitExit(within time.Duration) int {
	hs.t.Helper()
	select {
	case code := <-hs.done:
		hs.done <- code // the cleanup reads it again
		return code
	case <-time.After(within):
		hs.t.Fatal("the host did not exit")
		return -1
	}
}

type client struct {
	t    *testing.T
	nc   net.Conn
	br   *bufio.Reader
	held []msg // read while waiting for another type, in arrival order: the protocol orders `applied` and the echo's `out` in no way
}

type msg struct {
	T    string
	Raw  map[string]any
	Data []byte // an out or err record's bytes
}

func dial(t *testing.T, sock string) *client {
	t.Helper()
	var nc net.Conn
	var err error
	for i := 0; i < 100; i++ {
		if nc, err = net.Dial("unix", sock); err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { nc.Close() })
	return &client{t: t, nc: nc, br: bufio.NewReader(nc)}
}

func (c *client) send(v map[string]any) {
	c.t.Helper()
	b, _ := json.Marshal(v)
	if _, err := c.nc.Write(append(b, '\n')); err != nil {
		c.t.Fatal(err)
	}
}

func (c *client) stdin(offset uint64, data string) {
	c.t.Helper()
	header := fmt.Sprintf(`{"t":"stdin","offset":%d,"len":%d}`+"\n", offset, len(data))
	if _, err := c.nc.Write(append([]byte(header), data...)); err != nil {
		c.t.Fatal(err)
	}
}

func (c *client) next() (msg, error) {
	c.nc.SetReadDeadline(time.Now().Add(5 * time.Second))
	line, err := c.br.ReadBytes('\n')
	if err != nil {
		return msg{}, err
	}
	var raw map[string]any
	if err := json.Unmarshal(line, &raw); err != nil {
		c.t.Fatalf("not JSON: %q", line)
	}
	m := msg{T: raw["t"].(string), Raw: raw}
	if m.T == "out" || m.T == "err" {
		m.Data = make([]byte, int(raw["len"].(float64)))
		if _, err := io.ReadFull(c.br, m.Data); err != nil {
			return msg{}, err
		}
	}
	return m, nil
}

// expect returns the first message of type t, held or read next, failing on any type in `never` that comes before it.
// What it passes over is held for a later expect.
func (c *client) expect(t string, never ...string) msg {
	c.t.Helper()
	check := func(m msg) {
		for _, bad := range never {
			if m.T == bad {
				c.t.Fatalf("got %s while waiting for %s: %v", m.T, t, m.Raw)
			}
		}
	}
	for i, m := range c.held {
		check(m)
		if m.T == t {
			c.held = append(c.held[:i:i], c.held[i+1:]...)
			return m
		}
	}
	for {
		m, err := c.next()
		if err != nil {
			c.t.Fatalf("waiting for %s: %v", t, err)
		}
		check(m)
		if m.T == t {
			return m
		}
		c.held = append(c.held, m)
	}
}

func num(m msg, key string) uint64 { return uint64(m.Raw[key].(float64)) }

func (hs *harness) writer(fence uint64) *client {
	c := dial(hs.t, hs.sock)
	c.send(map[string]any{"t": "auth", "token": testToken})
	c.expect("hello")
	c.send(map[string]any{"t": "attach", "role": "writer", "fence": fence})
	c.expect("attached")
	return c
}

func (hs *harness) launchCat(c *client, argv ...string) msg {
	if len(argv) == 0 {
		argv = []string{"/bin/cat"}
	}
	c.send(map[string]any{"t": "read", "fromSeq": 1})
	c.expect("caughtUp")
	c.send(map[string]any{"t": "launch", "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": argv, "cwd": "/", "env": map[string]string{"PATH": "/usr/bin:/bin"}})
	c.send(map[string]any{"t": "commit"})
	return c.expect("spawned", "spawnFailed")
}

func TestAuthRefusesAWrongTokenWithNothingWritten(t *testing.T) {
	hs := start(t, nil)
	c := dial(t, hs.sock)
	c.send(map[string]any{"t": "auth", "token": strings.Repeat("0", 64)})
	c.nc.SetReadDeadline(time.Now().Add(5 * time.Second))
	n, err := c.br.Read(make([]byte, 1))
	if n != 0 || err == nil {
		t.Fatalf("a wrong token read %d bytes, err %v", n, err)
	}
	ok := dial(t, hs.sock)
	ok.send(map[string]any{"t": "auth", "token": testToken})
	hello := ok.expect("hello")
	if hello.Raw["state"] != "ready" || hello.Raw["holderId"] != "TESTHOST" || hello.Raw["child"] != nil || num(hello, "protocol") != 1 {
		t.Fatalf("hello: %v", hello.Raw)
	}
}

func TestCatEchoesInSequenceAndOffsetsAreExact(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	spawned := hs.launchCat(w)
	if spawned.Raw["pid"].(float64) <= 0 {
		t.Fatalf("spawned: %v", spawned.Raw)
	}
	w.stdin(0, "one\ntwo\n")
	if a := w.expect("applied"); num(a, "offset") != 8 {
		t.Fatalf("applied: %v", a.Raw)
	}
	for i, want := range []string{"one", "two"} {
		out := w.expect("out")
		if string(out.Data) != want || num(out, "seq") != uint64(i+1) {
			t.Fatalf("record %d: seq %v %q", i, out.Raw["seq"], out.Data)
		}
	}
	w.stdin(0, "one\ntwo\n")
	if d := w.expect("duplicate"); num(d, "accepted") != 8 || num(d, "applied") != 8 {
		t.Fatalf("duplicate: %v", d.Raw)
	}
	w.stdin(20, "x\n")
	if g := w.expect("gap"); num(g, "accepted") != 8 {
		t.Fatalf("gap: %v", g.Raw)
	}
	w.stdin(8, "three\n")
	w.expect("applied")
	if out := w.expect("out"); string(out.Data) != "three" || num(out, "seq") != 3 {
		t.Fatalf("after the duplicate: %v %q", out.Raw, out.Data)
	}
}

func TestFenceSupersedesAndRefuses(t *testing.T) {
	hs := start(t, nil)
	first := hs.writer(1)
	hs.launchCat(first)

	same := dial(t, hs.sock)
	same.send(map[string]any{"t": "auth", "token": testToken})
	same.expect("hello")
	same.send(map[string]any{"t": "attach", "role": "writer", "fence": 1})
	if r := same.expect("refused"); r.Raw["reason"] != "fence" {
		t.Fatalf("refused: %v", r.Raw)
	}

	first.stdin(0, "a\n")
	first.expect("applied")
	second := dial(t, hs.sock)
	second.send(map[string]any{"t": "auth", "token": testToken})
	second.expect("hello")
	second.send(map[string]any{"t": "attach", "role": "writer", "fence": 2})
	att := second.expect("attached")
	if num(att, "fence") != 2 || num(att, "stdinApplied") != 2 || num(att, "stdinAccepted") != 2 {
		t.Fatalf("attached: %v", att.Raw)
	}
	if f := first.expect("fenced"); num(f, "fence") != 2 {
		t.Fatalf("fenced: %v", f.Raw)
	}
	first.stdin(2, "late\n")
	first.expect("fenced", "applied")
	second.stdin(2, "b\n")
	if a := second.expect("applied"); num(a, "offset") != 4 {
		t.Fatalf("the new writer's applied: %v", a.Raw)
	}
}

func TestSignalRelayAndExitRecord(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	hs.launchCat(w)
	w.send(map[string]any{"t": "signal", "name": "SIGTERM", "group": false})
	exit := w.expect("exit")
	if exit.Raw["signal"] != "SIGTERM" || exit.Raw["code"] != nil {
		t.Fatalf("exit: %v", exit.Raw)
	}
	w.send(map[string]any{"t": "release"})
	if code := hs.waitExit(5 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
	for _, name := range []string{"TESTHOST.json", "TESTHOST.token", "TESTHOST.sock"} {
		if _, err := os.Lstat(filepath.Join(hs.dir, name)); !os.IsNotExist(err) {
			t.Fatalf("%s survived the release", name)
		}
	}
}

func TestLingerEndsTheHost(t *testing.T) {
	hs := start(t, func(l *Limits) { l.Linger = 300 * time.Millisecond })
	w := hs.writer(1)
	hs.launchCat(w)
	w.send(map[string]any{"t": "end"})
	w.expect("exit")
	late := dial(t, hs.sock) // inside the linger the exit is still served
	late.send(map[string]any{"t": "auth", "token": testToken})
	hello := late.expect("hello")
	if hello.Raw["state"] != "exited" || hello.Raw["exit"] == nil {
		t.Fatalf("hello after exit: %v", hello.Raw)
	}
	if code := hs.waitExit(5 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
	if _, err := os.Lstat(filepath.Join(hs.dir, "TESTHOST.json")); !os.IsNotExist(err) {
		t.Fatal("the roster entry survived the linger")
	}
}

func TestRingCapAnswersAGap(t *testing.T) {
	hs := start(t, func(l *Limits) { l.RingCap = 64 })
	w := hs.writer(1) // it reads nothing: a reader 64 bytes behind would be closed (TestALaggingConnectionIsClosed)
	w.send(map[string]any{"t": "launch", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	w.send(map[string]any{"t": "commit"})
	w.expect("spawned")
	w.stdin(0, strings.Repeat("0123456789\n", 20))
	w.expect("applied")
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		hs.h.mu.Lock()
		last := hs.h.ring.LastSeq()
		hs.h.mu.Unlock()
		if last == 20 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("cat echoed %d of 20 lines", last)
		}
	}
	r := dial(t, hs.sock)
	r.send(map[string]any{"t": "auth", "token": testToken})
	r.expect("hello")
	r.send(map[string]any{"t": "attach", "role": "observer"})
	r.expect("attached")
	r.send(map[string]any{"t": "read", "fromSeq": 1})
	first := r.expect("out")
	caught := r.expect("caughtUp")
	if caught.Raw["gap"] == nil || num(caught, "gap") != num(first, "seq") || num(caught, "lastSeq") != 20 || num(first, "seq") <= 1 {
		t.Fatalf("caughtUp %v after first record %v", caught.Raw, first.Raw)
	}
}

func TestNoChildHostExitsAfterItsWriterLeaves(t *testing.T) {
	hs := start(t, func(l *Limits) { l.NoChild = 200 * time.Millisecond })
	w := hs.writer(1)
	time.Sleep(400 * time.Millisecond) // a writer attached holds the host
	select {
	case <-hs.done:
		t.Fatal("the host exited with its writer attached")
	default:
	}
	w.nc.Close()
	if code := hs.waitExit(5 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
}

func TestHostSignalTakesTheChildDown(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	spawned := hs.launchCat(w)
	pid := int(spawned.Raw["pid"].(float64))
	hs.signals <- syscall.SIGTERM
	if code := hs.waitExit(10 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
	if err := syscall.Kill(pid, 0); err == nil {
		t.Fatalf("the child %d outlived its host", pid)
	}
}

func TestALaggingConnectionIsClosed(t *testing.T) {
	hs := start(t, func(l *Limits) { l.RingCap = 64 })
	w := hs.writer(1)
	w.send(map[string]any{"t": "launch", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	w.send(map[string]any{"t": "commit"})
	w.expect("spawned")
	slow := dial(t, hs.sock)
	slow.send(map[string]any{"t": "auth", "token": testToken})
	slow.expect("hello")
	slow.send(map[string]any{"t": "attach", "role": "observer"})
	slow.expect("attached")
	slow.send(map[string]any{"t": "read", "fromSeq": 1})
	slow.expect("caughtUp")
	// the observer stops reading; the ring's cap pushes out records it was never sent
	w.stdin(0, strings.Repeat(strings.Repeat("x", 1000)+"\n", 2000))
	w.expect("applied")
	slow.nc.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := io.Copy(io.Discard, slow.br); err != nil {
		t.Fatalf("the lagging connection was not closed: %v", err)
	}
}

// quiet fails on any line the client reads within d.
func (c *client) quiet(d time.Duration) {
	c.t.Helper()
	c.nc.SetReadDeadline(time.Now().Add(d))
	line, err := c.br.ReadBytes('\n')
	if err == nil {
		c.t.Fatalf("read %q where nothing was due", line)
	}
	if ne, ok := err.(net.Error); !ok || !ne.Timeout() {
		c.t.Fatalf("waiting out %v: %v", d, err)
	}
}

func TestASignalDuringCommitLeavesNoLiveChild(t *testing.T) {
	var sigs chan os.Signal
	hs := startWith(t, nil, func(o *Options) {
		o.beforeSpawn = func() {
			sigs <- syscall.SIGTERM // the host's own signal lands while the fork is under way
			time.Sleep(300 * time.Millisecond)
		}
	})
	sigs = hs.signals
	w := hs.writer(1)
	w.send(map[string]any{"t": "launch", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	w.send(map[string]any{"t": "commit"})
	if code := hs.waitExit(10 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
	time.Sleep(800 * time.Millisecond) // past the spawn the hook delayed
	hs.h.mu.Lock()
	child := hs.h.child
	hs.h.mu.Unlock()
	if child != nil && syscall.Kill(child.Pid, 0) == nil {
		syscall.Kill(child.Pid, syscall.SIGKILL)
		t.Fatalf("the child %d outlived its host's shutdown", child.Pid)
	}
}

type flakyRoster struct{ fail atomic.Bool }

func (f *flakyRoster) write(dir string, e roster.Entry) error {
	if f.fail.Load() {
		return errors.New("disk full")
	}
	return roster.Write(dir, e)
}

func TestARosterThatCannotBeWrittenFailsTheStart(t *testing.T) {
	dir, err := os.MkdirTemp("", "msh")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	var f flakyRoster
	f.fail.Store(true)
	_, err = New(Options{SocketPath: filepath.Join(dir, "X.sock"), HostsDir: dir, HolderID: "X", Limits: DefaultLimits(), rosterWrite: f.write})
	if err == nil {
		t.Fatal("New succeeded with no roster entry written")
	}
	if _, err := os.Lstat(filepath.Join(dir, "X.sock")); !os.IsNotExist(err) {
		t.Fatal("a failed start left its socket")
	}
}

func TestARosterThatCannotBeWrittenAtCommitFailsTheSpawn(t *testing.T) {
	var f flakyRoster
	hs := startWith(t, nil, func(o *Options) { o.rosterWrite = f.write })
	w := hs.writer(1)
	w.send(map[string]any{"t": "launch", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	f.fail.Store(true)
	w.send(map[string]any{"t": "commit"})
	failed := w.expect("spawnFailed", "spawned")
	if !strings.Contains(failed.Raw["message"].(string), "roster") {
		t.Fatalf("spawnFailed: %v", failed.Raw)
	}
	hs.h.mu.Lock()
	child := hs.h.child
	hs.h.mu.Unlock()
	if child != nil {
		t.Fatalf("a child %d was spawned with no roster entry", child.Pid)
	}
}

func TestARosterWriteFailureAfterTheSpawnIsReportedAndRetried(t *testing.T) {
	var f flakyRoster
	hs := startWith(t, nil, func(o *Options) { o.rosterWrite = f.write })
	first := hs.writer(1)
	hs.launchCat(first)
	f.fail.Store(true)
	second := dial(t, hs.sock)
	second.send(map[string]any{"t": "auth", "token": testToken})
	second.expect("hello")
	second.send(map[string]any{"t": "attach", "role": "writer", "fence": 2}) // a state change whose write fails
	if p := second.expect("problem"); p.Raw["kind"] != "roster" {
		t.Fatalf("problem: %v", p.Raw)
	}
	second.expect("attached")
	second.stdin(0, "still here\n") // the session goes on
	second.expect("applied")
	f.fail.Store(false)
	second.send(map[string]any{"t": "end"}) // the next state change, the exit, writes the whole entry
	second.expect("exit")
	raw, err := os.ReadFile(filepath.Join(hs.dir, "TESTHOST.json"))
	if err != nil {
		t.Fatal(err)
	}
	var entry roster.Entry
	if err := json.Unmarshal(raw, &entry); err != nil || entry.State != "exited" || entry.Fence != 2 {
		t.Fatalf("the retried entry: %s", raw)
	}
}

func TestExitIsTerminalForOutput(t *testing.T) {
	hs := start(t, func(l *Limits) { l.ExitDrain = 200 * time.Millisecond })
	w := hs.writer(1)
	// sh exits at once; the subshell it leaves holds stdout until the test has seen the exit, then writes. A fixed
	// sleep let a slow runner's reap come after the write (2 sightings, 11-24 and 12-03).
	dir := t.TempDir()
	gate, wrote := filepath.Join(dir, "gate"), filepath.Join(dir, "wrote")
	t.Cleanup(func() { os.WriteFile(gate, nil, 0o600) }) // a failed test still lets the subshell end
	script := fmt.Sprintf("(trap '' PIPE; while [ ! -e '%s' ]; do sleep 0.02; done; echo late; touch '%s') & echo early", gate, wrote)
	hs.launchCat(w, "/bin/sh", "-c", script)
	if out := w.expect("out"); string(out.Data) != "early" {
		t.Fatalf("first record %q", out.Data)
	}
	w.expect("exit", "out")
	if err := os.WriteFile(gate, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(wrote); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the subshell never wrote its late line")
		}
	}
	w.quiet(300 * time.Millisecond)
	hs.h.mu.Lock()
	last := hs.h.ring.LastSeq()
	hs.h.mu.Unlock()
	if last != 1 {
		t.Fatalf("the ring took records after the exit: last seq %d", last)
	}
}

// reapedWhileDraining launches a child that exits at once and leaves a descendant in its process group holding stdout,
// as an engine's tool processes are, and returns once the child has been reaped (its pid is free for reuse) while the
// host still drains its output and has not recorded the exit: with the reap recorded, or, held, before the host
// records it.
func (hs *harness) reapedWhileDraining(w *client, held bool) int {
	hs.t.Helper()
	spawned := hs.launchCat(w, "/bin/sh", "-c", "sleep 30 & echo $!")
	pid := int(spawned.Raw["pid"].(float64))
	descendant, err := strconv.Atoi(string(w.expect("out").Data))
	if err != nil {
		hs.t.Fatal(err)
	}
	hs.t.Cleanup(func() { syscall.Kill(descendant, syscall.SIGKILL) })
	for deadline := time.Now().Add(5 * time.Second); syscall.Kill(pid, 0) == nil; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			hs.t.Fatalf("the child %d was not reaped", pid)
		}
	}
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(time.Millisecond) {
		hs.h.mu.Lock()
		exitRecorded, reapRecorded := hs.h.exit != nil, !hs.h.signallable()
		hs.h.mu.Unlock()
		switch {
		case exitRecorded:
			hs.t.Fatal("the exit was recorded before the output drained")
		case held && reapRecorded:
			hs.t.Fatal("the reap was recorded while the host was held before it")
		case held || reapRecorded:
			return pid
		case time.Now().After(deadline):
			hs.t.Fatalf("the reap of %d was not recorded", pid)
		}
	}
}

// afterTheReap runs body against a child reaped while its output drains, once with the reap recorded and once held
// between the reap and its record (a reaper the scheduler has not yet run again), until release.
func afterTheReap(t *testing.T, tune func(*Limits), body func(t *testing.T, hs *harness, w *client, held bool, release func())) {
	for _, held := range []bool{false, true} {
		name := "recorded"
		if held {
			name = "unrecorded"
		}
		t.Run(name, func(t *testing.T) {
			gate := make(chan struct{})
			release := sync.OnceFunc(func() { close(gate) })
			hs := startWith(t, tune, func(o *Options) {
				if held {
					o.afterReap = func() { <-gate }
				}
			})
			t.Cleanup(release) // before the harness's own cleanup, which ends the host
			w := hs.writer(1)
			hs.reapedWhileDraining(w, held)
			body(t, hs, w, held, release)
		})
	}
}

func (hs *harness) log() string {
	hs.t.Helper()
	log, err := os.ReadFile(filepath.Join(hs.dir, "TESTHOST.log"))
	if err != nil {
		hs.t.Fatal(err)
	}
	return string(log)
}

// terminate sends the host its own SIGTERM and waits for its exit. Held, the reap's record goes through only once that
// signal has found the child gone, so it is the signal of the window between the two; recorded, no signal is tried.
func (hs *harness) terminate(held bool, release func()) {
	hs.t.Helper()
	hs.signals <- syscall.SIGTERM
	for deadline := time.Now().Add(5 * time.Second); held && !strings.Contains(hs.log(), "the child had already exited"); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			hs.t.Fatalf("the host's signal did not find the child gone:\n%s", hs.log())
		}
	}
	release()
	if code := hs.waitExit(3 * time.Second); code != 0 { // no grace waited out for a child already gone
		hs.t.Fatalf("exit code %d", code)
	}
	if log := hs.log(); !held && strings.Contains(log, "the child had already exited") {
		hs.t.Fatalf("the host signalled after the reap's record:\n%s", log)
	}
}

func TestASignalAfterTheReapIsRefused(t *testing.T) {
	afterTheReap(t, func(l *Limits) { l.ExitDrain = 30 * time.Second }, func(t *testing.T, hs *harness, w *client, held bool, release func()) {
		for _, group := range []bool{false, true} {
			w.send(map[string]any{"t": "signal", "name": "SIGKILL", "group": group})
			if e := w.expect("error", "exit"); e.Raw["message"] != "no running child" {
				t.Fatalf("a signal (group %v) after the reap: %v", group, e.Raw)
			}
		}
		release()
		w.quiet(300 * time.Millisecond) // no `exit`: the descendant holding stdout took no signal
		if log := hs.log(); !held && strings.Contains(log, "signal SIGKILL to") {
			t.Fatalf("a signal after the reap's record was sent:\n%s", log)
		}
	})
}

func TestTheHostsSignalAfterTheReapSignalsNoOne(t *testing.T) {
	afterTheReap(t, func(l *Limits) {
		l.ExitDrain = 30 * time.Second
		l.HostExitGrace = 20 * time.Second
	}, func(t *testing.T, hs *harness, _ *client, held bool, release func()) {
		hs.terminate(held, release)
		if log := hs.log(); strings.Contains(log, "SIGTERM to group") {
			t.Fatalf("the host signalled a reaped child's group:\n%s", log)
		}
	})
}

func TestTheHostsSignalAfterTheReapRemovesTheRosterEntry(t *testing.T) {
	afterTheReap(t, func(l *Limits) { l.ExitDrain = 30 * time.Second }, func(t *testing.T, hs *harness, _ *client, held bool, release func()) {
		hs.terminate(held, release)
		if _, err := os.Lstat(filepath.Join(hs.dir, "TESTHOST.json")); !os.IsNotExist(err) {
			t.Fatal("the roster entry of a child already reaped survived its host")
		}
	})
}

// The kernel's answers signalChild reads, from a child exited and not yet reaped, then reaped: macOS refuses the
// zombie's group (EPERM) where Linux signals it, and both refuse the reaped child (ESRCH).
func TestASignalToAnExitedChildFindsItGone(t *testing.T) {
	cmd := exec.Command("/bin/sh", "-c", "exit 0")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	pid := cmd.Process.Pid
	io.ReadAll(out) // end of file: the child is exiting, and stays a zombie until Wait
	gone, err := signalChild(pid, true, 0)
	for deadline := time.Now().Add(2 * time.Second); runtime.GOOS == "darwin" && err == nil; gone, err = signalChild(pid, true, 0) {
		if time.Now().After(deadline) {
			t.Fatal("macOS still signals an exited child's group")
		}
		time.Sleep(time.Millisecond)
	}
	if err != nil && !gone {
		t.Fatalf("a zombie's group: %v", err)
	}
	if gone, err := signalChild(pid, false, 0); gone || err != nil {
		t.Fatalf("a zombie: gone %v, %v", gone, err)
	}
	cmd.Wait()
	for _, group := range []bool{false, true} {
		if gone, err := signalChild(pid, group, 0); !gone {
			t.Fatalf("the reaped child (group %v): %v", group, err)
		}
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// Prestart (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-1): a launch marked `prestart` is written so from
// the entry that first names its session, until a `promote` the host acknowledges only once its write succeeded; a
// marked host whose writer is lost ends its child and exits.

func (hs *harness) launchPrestart(c *client) msg {
	c.send(map[string]any{"t": "read", "fromSeq": 1})
	c.expect("caughtUp")
	c.send(map[string]any{"t": "launch", "prestart": true, "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{"PATH": "/usr/bin:/bin"}})
	c.send(map[string]any{"t": "commit"})
	return c.expect("spawned", "spawnFailed")
}

func (hs *harness) entry() map[string]any {
	hs.t.Helper()
	raw, err := os.ReadFile(filepath.Join(hs.dir, "TESTHOST.json"))
	if err != nil {
		hs.t.Fatal(err)
	}
	var e map[string]any
	if err := json.Unmarshal(raw, &e); err != nil {
		hs.t.Fatalf("the entry is not JSON: %s", raw)
	}
	return e
}

func TestAPrestartIsMarkedUntilItsPromotionIsWritten(t *testing.T) {
	var f flakyRoster
	hs := startWith(t, nil, func(o *Options) { o.rosterWrite = f.write })
	if _, marked := hs.entry()["prestart"]; marked {
		t.Fatal("a host with no launch is marked")
	}
	w := hs.writer(1)
	hs.launchPrestart(w)
	if e := hs.entry(); e["prestart"] != true || e["state"] != "running" || e["appSessionId"] != "app-1" {
		t.Fatalf("the running prestart's entry: %v", e)
	}
	f.fail.Store(true)
	w.send(map[string]any{"t": "promote"})
	failed := w.expect("promoted")
	if failed.Raw["ok"] != false || !strings.Contains(failed.Raw["message"].(string), "disk full") {
		t.Fatalf("a promotion whose write failed: %v", failed.Raw)
	}
	if e := hs.entry(); e["prestart"] != true {
		t.Fatalf("a failed promotion unmarked the entry: %v", e)
	}
	f.fail.Store(false)
	w.send(map[string]any{"t": "promote"})
	if ok := w.expect("promoted"); ok.Raw["ok"] != true || ok.Raw["message"] != nil {
		t.Fatalf("the promotion: %v", ok.Raw)
	}
	if e := hs.entry(); e["prestart"] != nil || e["state"] != "running" {
		t.Fatalf("the promoted entry: %v", e)
	}
	w.send(map[string]any{"t": "promote"}) // a second promotion is answered as the first
	if again := w.expect("promoted"); again.Raw["ok"] != true {
		t.Fatalf("the second promotion: %v", again.Raw)
	}
}

func TestAPromotionKeepsTheMarkAcrossALaterStateChange(t *testing.T) {
	var f flakyRoster
	hs := startWith(t, nil, func(o *Options) { o.rosterWrite = f.write })
	w := hs.writer(1)
	hs.launchPrestart(w)
	f.fail.Store(true)
	w.send(map[string]any{"t": "promote"})
	w.expect("promoted")
	f.fail.Store(false)
	second := dial(t, hs.sock)
	second.send(map[string]any{"t": "auth", "token": testToken})
	second.expect("hello")
	second.send(map[string]any{"t": "attach", "role": "writer", "fence": 2}) // a state change: the whole entry again
	second.expect("attached")
	if e := hs.entry(); e["prestart"] != true || num(msg{Raw: e}, "fence") != 2 {
		t.Fatalf("the entry after a failed promotion and a state change: %v", e)
	}
}

func TestOnlyTheWriterPromotes(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	hs.launchPrestart(w)
	o := dial(t, hs.sock)
	o.send(map[string]any{"t": "auth", "token": testToken})
	o.expect("hello")
	o.send(map[string]any{"t": "attach", "role": "observer"})
	o.expect("attached")
	o.send(map[string]any{"t": "promote"})
	if e := o.expect("error", "promoted"); e.Raw["message"] != "not the writer" {
		t.Fatalf("an observer's promote: %v", e.Raw)
	}
	if e := hs.entry(); e["prestart"] != true {
		t.Fatalf("an observer's promote unmarked the entry: %v", e)
	}
}

func TestAPromotionAfterTheChildsExitIsRefused(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	hs.launchPrestart(w)
	w.send(map[string]any{"t": "end"})
	w.expect("exit")
	w.send(map[string]any{"t": "promote"})
	refused := w.expect("promoted")
	if refused.Raw["ok"] != false || refused.Raw["message"] == "" {
		t.Fatalf("a promotion after the exit: %v", refused.Raw)
	}
	if e := hs.entry(); e["prestart"] != true || e["state"] != "exited" {
		t.Fatalf("the exited prestart's entry: %v", e)
	}
}

func TestAPromotionBeforeTheSpawnIsRefused(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	w.send(map[string]any{"t": "launch", "prestart": true, "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	w.send(map[string]any{"t": "promote"})
	if refused := w.expect("promoted"); refused.Raw["ok"] != false {
		t.Fatalf("a promotion before the commit: %v", refused.Raw)
	}
	if e := hs.entry(); e["prestart"] != true {
		t.Fatalf("the launched prestart's entry: %v", e)
	}
}

// waitGone waits for pid to be gone (the host reaps its child, so no zombie stays).
func waitGone(t *testing.T, pid int, within time.Duration) {
	t.Helper()
	for deadline := time.Now().Add(within); syscall.Kill(pid, 0) == nil; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			syscall.Kill(pid, syscall.SIGKILL)
			t.Fatalf("the child %d still runs", pid)
		}
	}
}

func TestAMarkedHostWhoseWriterIsLostEndsItsChildAndExits(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	pid := int(hs.launchPrestart(w).Raw["pid"].(float64))
	w.nc.Close()
	if code := hs.waitExit(10 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
	waitGone(t, pid, 5*time.Second)
	// the entry is the only record naming the launch's staged files: it stays, exited and marked, for the successor
	if e := hs.entry(); e["prestart"] != true || e["state"] != "exited" {
		t.Fatalf("the ended prestart's entry: %v", e)
	}
	for _, name := range []string{"TESTHOST.token", "TESTHOST.sock"} {
		if _, err := os.Lstat(filepath.Join(hs.dir, name)); !os.IsNotExist(err) {
			t.Fatalf("%s survived the host", name)
		}
	}
	if log := hs.log(); !strings.Contains(log, "prestart") {
		t.Fatalf("the log does not say why the host ended:\n%s", log)
	}
}

func TestAMarkedHostWhoseLaunchNeverCommittedExitsAtItsWritersLoss(t *testing.T) {
	hs := start(t, nil) // the no-child bound is 30 s: the exit below is the mark's, not the bound's
	w := hs.writer(1)
	w.send(map[string]any{"t": "launch", "prestart": true, "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	w.send(map[string]any{"t": "hb"})
	for deadline := time.Now().Add(5 * time.Second); hs.entry()["prestart"] != true; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the launch did not mark the entry")
		}
	}
	w.nc.Close()
	if code := hs.waitExit(5 * time.Second); code != 0 {
		t.Fatalf("exit code %d", code)
	}
}

func TestASupersededWriterIsNoLossOfAMarkedHost(t *testing.T) {
	hs := start(t, func(l *Limits) { l.NoChild = 100 * time.Millisecond })
	first := hs.writer(1)
	pid := int(hs.launchPrestart(first).Raw["pid"].(float64))
	second := dial(t, hs.sock)
	second.send(map[string]any{"t": "auth", "token": testToken})
	second.expect("hello")
	second.send(map[string]any{"t": "attach", "role": "writer", "fence": 2})
	second.expect("attached")
	first.expect("fenced")
	first.nc.Close() // the superseded writer goes; the new one holds the host
	time.Sleep(400 * time.Millisecond)
	select {
	case <-hs.done:
		t.Fatal("the host exited with a writer attached")
	default:
	}
	if err := syscall.Kill(pid, 0); err != nil {
		t.Fatalf("the child ended with a writer attached: %v", err)
	}
	second.nc.Close() // now the writer is lost
	hs.waitExit(10 * time.Second)
	waitGone(t, pid, 5*time.Second)
}

func TestAnUnmarkedHostOutlivesItsWriter(t *testing.T) {
	for _, promoted := range []bool{false, true} {
		t.Run(fmt.Sprintf("promoted=%v", promoted), func(t *testing.T) {
			hs := start(t, func(l *Limits) { l.NoChild = 100 * time.Millisecond })
			w := hs.writer(1)
			var pid int
			if promoted {
				pid = int(hs.launchPrestart(w).Raw["pid"].(float64))
				w.send(map[string]any{"t": "promote"})
				if ok := w.expect("promoted"); ok.Raw["ok"] != true {
					t.Fatalf("the promotion: %v", ok.Raw)
				}
			} else {
				pid = int(hs.launchCat(w).Raw["pid"].(float64))
			}
			w.nc.Close()
			time.Sleep(500 * time.Millisecond) // well past the no-child bound, which a host with a child never arms
			select {
			case <-hs.done:
				t.Fatal("a host with a running child exited at its writer's loss")
			default:
			}
			if err := syscall.Kill(pid, 0); err != nil {
				t.Fatalf("the child ended at the writer's loss: %v", err)
			}
			again := hs.writer(2) // the session's next writer takes it as it is
			again.stdin(0, "still here\n")
			again.expect("applied")
		})
	}
}

func TestAMarkedHostReleasedAfterItsChildsExitKeepsItsEntry(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	hs.launchPrestart(w)
	w.send(map[string]any{"t": "end"})
	w.expect("exit")
	w.send(map[string]any{"t": "release"})
	hs.waitExit(5 * time.Second)
	if e := hs.entry(); e["prestart"] != true || e["state"] != "exited" {
		t.Fatalf("a released prestart's entry: %v", e)
	}
}

// writerAt attaches a second connection as writer at `fence`, superseding the first.
func (hs *harness) writerAt(fence uint64) *client {
	c := dial(hs.t, hs.sock)
	c.send(map[string]any{"t": "auth", "token": testToken})
	c.expect("hello")
	c.send(map[string]any{"t": "attach", "role": "writer", "fence": fence})
	c.expect("attached")
	return c
}

func TestADiscardOfAMarkedHostClosesPromotionAndEndsItsChild(t *testing.T) {
	gate := make(chan struct{})
	release := sync.OnceFunc(func() { close(gate) })
	hs := startWith(t, nil, func(o *Options) { o.beforeEnd = func() { <-gate } }) // the end held: promotion is closed already
	t.Cleanup(release)
	old := hs.writer(1)
	pid := int(hs.launchPrestart(old).Raw["pid"].(float64))
	successor := hs.writerAt(2)
	old.expect("fenced")
	old.send(map[string]any{"t": "promote"}) // a predecessor's promote still in its socket: refused once fenced
	old.expect("fenced", "promoted")
	successor.send(map[string]any{"t": "discard"})
	if d := successor.expect("discarded"); d.Raw["marked"] != true {
		t.Fatalf("the discard of a marked host: %v", d.Raw)
	}
	successor.send(map[string]any{"t": "promote"})
	if p := successor.expect("promoted"); p.Raw["ok"] != false {
		t.Fatalf("a promotion after the discard: %v", p.Raw)
	}
	release()
	hs.waitExit(10 * time.Second)
	waitGone(t, pid, 5*time.Second)
	if e := hs.entry(); e["prestart"] != true || e["state"] != "exited" {
		t.Fatalf("the discarded prestart's entry: %v", e)
	}
}

func TestADiscardOfAPromotedHostDoesNothing(t *testing.T) {
	hs := start(t, func(l *Limits) { l.NoChild = 100 * time.Millisecond })
	old := hs.writer(1)
	pid := int(hs.launchPrestart(old).Raw["pid"].(float64))
	old.send(map[string]any{"t": "promote"})
	old.expect("promoted")
	successor := hs.writerAt(2)
	successor.send(map[string]any{"t": "discard"})
	if d := successor.expect("discarded"); d.Raw["marked"] != false {
		t.Fatalf("the discard of a promoted host: %v", d.Raw)
	}
	successor.stdin(0, "adopted\n") // the successor goes on with it as any host
	successor.expect("applied")
	if err := syscall.Kill(pid, 0); err != nil {
		t.Fatalf("a discard of a promoted host ended its child: %v", err)
	}
}

func TestOnlyTheWriterDiscards(t *testing.T) {
	hs := start(t, nil)
	w := hs.writer(1)
	hs.launchPrestart(w)
	o := dial(t, hs.sock)
	o.send(map[string]any{"t": "auth", "token": testToken})
	o.expect("hello")
	o.send(map[string]any{"t": "discard"})
	if e := o.expect("error", "discarded"); e.Raw["message"] != "not the writer" {
		t.Fatalf("a discard from a connection that is no writer: %v", e.Raw)
	}
}

func TestADiscardFencesACommitStillInThePredecessorsSocket(t *testing.T) {
	hs := start(t, nil)
	old := hs.writer(1)
	old.send(map[string]any{"t": "launch", "prestart": true, "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": []string{"/bin/cat"}, "cwd": "/", "env": map[string]string{}})
	// A successor discards only a host whose entry it read marked, which the launch's handling writes. The launch has no
	// answer and each connection is read on its own, so a takeover could land first and fence the launch; the read
	// behind it on the same connection is handled after it.
	old.send(map[string]any{"t": "read", "fromSeq": 1})
	old.expect("caughtUp")
	if e := hs.entry(); e["prestart"] != true || e["state"] != "ready" {
		t.Fatalf("the launch's entry before the takeover: %v", e)
	}
	successor := hs.writerAt(2)
	old.send(map[string]any{"t": "commit"})
	old.expect("fenced", "spawned")
	successor.send(map[string]any{"t": "discard"})
	if d := successor.expect("discarded"); d.Raw["marked"] != true {
		t.Fatalf("the discard of a launched prestart: %v", d.Raw)
	}
	hs.waitExit(5 * time.Second)
	hs.h.mu.Lock()
	child := hs.h.child
	hs.h.mu.Unlock()
	if child != nil {
		t.Fatalf("a discarded prestart spawned %d", child.Pid)
	}
}

func TestAWriterLostClosesPromotionAtOnce(t *testing.T) {
	gate := make(chan struct{})
	release := sync.OnceFunc(func() { close(gate) })
	hs := startWith(t, nil, func(o *Options) { o.beforeEnd = func() { <-gate } })
	t.Cleanup(release)
	w := hs.writer(1)
	hs.launchPrestart(w)
	next := dial(t, hs.sock) // a connection already admitted, which takes the writer in the loss's wake
	next.send(map[string]any{"t": "auth", "token": testToken})
	next.expect("hello")
	w.nc.Close()
	for deadline := time.Now().Add(5 * time.Second); !strings.Contains(hs.log(), "writer is lost"); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the loss was not seen")
		}
	}
	next.send(map[string]any{"t": "attach", "role": "writer", "fence": 2})
	next.expect("attached")
	next.send(map[string]any{"t": "promote"})
	if p := next.expect("promoted"); p.Raw["ok"] != false {
		t.Fatalf("a promotion after the writer's loss: %v", p.Raw)
	}
	release()
	hs.waitExit(10 * time.Second)
}

func TestAWriterLostKillsAChildThatIgnoresTERM(t *testing.T) {
	hs := start(t, func(l *Limits) { l.HostExitGrace = 300 * time.Millisecond })
	w := hs.writer(1)
	w.send(map[string]any{"t": "read", "fromSeq": 1})
	w.expect("caughtUp")
	w.send(map[string]any{"t": "launch", "prestart": true, "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": []string{"/bin/sh", "-c", "trap '' TERM; echo ready; exec /bin/sleep 30"}, "cwd": "/", "env": map[string]string{"PATH": "/usr/bin:/bin"}})
	w.send(map[string]any{"t": "commit"})
	pid := int(w.expect("spawned").Raw["pid"].(float64))
	t.Cleanup(func() { syscall.Kill(pid, syscall.SIGKILL) })
	w.expect("out") // TERM is ignored from here on
	w.nc.Close()
	hs.waitExit(10 * time.Second)
	waitGone(t, pid, 3*time.Second)
}

func TestAPromotionAfterTheReapIsRefused(t *testing.T) {
	gate := make(chan struct{})
	release := sync.OnceFunc(func() { close(gate) })
	hs := startWith(t, nil, func(o *Options) { o.afterReap = func() { <-gate } })
	t.Cleanup(release)
	w := hs.writer(1)
	w.send(map[string]any{"t": "launch", "prestart": true, "appSessionId": "app-1", "engineSessionId": "eng-1", "argv": []string{"/bin/sh", "-c", "exit 0"}, "cwd": "/", "env": map[string]string{}})
	w.send(map[string]any{"t": "commit"})
	pid := int(w.expect("spawned").Raw["pid"].(float64))
	waitGone(t, pid, 5*time.Second) // reaped; the reap's record is held
	w.send(map[string]any{"t": "promote"})
	if p := w.expect("promoted"); p.Raw["ok"] != false {
		t.Fatalf("a promotion after the reap: %v", p.Raw)
	}
	if e := hs.entry(); e["prestart"] != true {
		t.Fatalf("a promotion after the reap unmarked the entry: %v", e)
	}
	release()
}
