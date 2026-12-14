import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, spaces, checking, exec, home, shared, setShared } from "herdr";

const LSOF_ARGS = ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcnt"];
const REMOTE_SCAN = String.raw`
if command -v ss >/dev/null 2>&1; then
  printf 'ss\n'
  exec ss -H -ltnp
elif command -v lsof >/dev/null 2>&1; then
  printf 'lsof\n'
  exec lsof ${LSOF_ARGS.join(" ")}
else
  exit 127
fi
`;

function parseSs(output) {
  const listeners = new Map();
  for (const line of output.split("\n")) {
    const fields = /^\s*LISTEN\s+\d+\s+\d+\s+(\S+)\s+\S+(?:\s+(.*))?$/.exec(line);
    if (!fields) continue;
    const endpoint = /^(\S+):(\d{1,5})$/.exec(fields[1]);
    if (!endpoint) continue;
    const [, address, portText] = endpoint;
    const port = Number(portText);
    if (port < 1 || port > 65535) continue;
    const owners = Array.from((fields[2] ?? "").matchAll(/"([^"]*)",pid=(\d+)/g));
    for (const [, command, pid] of owners.length ? owners : [["", "", ""]]) {
      const id = pid + "-" + address + "-" + port;
      const host = address.includes(":") && !address.startsWith("[")
        ? "[" + address + "]"
        : address;
      listeners.set(id, { id, pid, command, address: host, port, host });
    }
  }
  return [...listeners.values()].sort((a, b) => a.port - b.port);
}

function parseListeners(output) {
  const listeners = new Map();
  let pid, command, family;
  for (const line of output.split("\n")) {
    const value = line.slice(1);
    switch (line[0]) {
      case "p":
        pid = /^\d+$/.test(value) ? value : "";
        command = "";
        family = "";
        break;
      case "c":
        command = value;
        break;
      case "f":
        family = "";
        break;
      case "t":
        family = value;
        break;
      case "n": {
        const endpoint =
          /^(\*|[\d.]+|\[[\da-f:.]+(?:%[\w.-]+)?\]):(\d{1,5})$/i.exec(value);
        if (!pid || !endpoint || !["IPv4", "IPv6"].includes(family)) break;
        const [, address, portText] = endpoint;
        const port = Number(portText);
        if (port < 1 || port > 65535) break;
        const loopback = family === "IPv6" ? "[::1]" : "127.0.0.1";
        const host = address === "*" ? loopback : address;
        const id = pid + "-" + family + "-" + address + "-" + port;
        listeners.set(id, { id, pid, command, address, port, host });
        break;
      }
    }
  }
  return [...listeners.values()].sort((a, b) => a.port - b.port);
}

function filterList(rows, input, searchText) {
  const showSearch = rows.length > 3;
  const query = showSearch ? input.value().trim().toLowerCase() : "";
  const terms = query.split(/\s+/);
  const matches = query
    ? rows.filter((row) => {
        const text = searchText(row).toLowerCase();
        return terms.every((term) => text.includes(term));
      })
    : rows;
  const count = query ? matches.length + "/" + rows.length : rows.length;
  return { showSearch, query, matches, count };
}

export default class Ports extends View {
  init(_props, cx) {
    this.data = { machines: [], rows: [] };
    this.remote = InputState.new({ placeholder: "Remote port" });
    this.local = InputState.new({ placeholder: "Mac · same" });
    this.description = InputState.new({
      placeholder: "Service label (optional)",
    });
    this.editDescription = InputState.new({ placeholder: "Service label" });
    this.editDescription.on("submit", (_e, cx) => this.saveDescription(cx));
    for (const input of [this.remote, this.local, this.description])
      input.on("submit", (_e, cx) => this.create(cx));
    this.forwardSearch = InputState.new({ placeholder: "Search forwards" });
    this.listenerSearch = InputState.new({ placeholder: "Search listeners" });
    for (const search of [this.forwardSearch, this.listenerSearch])
      search.on("change", (_e, cx) => cx.notify());
    this.listeners = [];
    if (!checking()) cx.timer.every(5000, (cx) => this.refresh(cx));
  }
  refresh(cx) {
    this.update(cx);
    this.scanListeners(cx);
  }
  scanListeners(cx) {
    const machine = this.name;
    if (checking() || (this.scan && this.scan.machine === machine)) return;
    if (this.listenerMachine !== machine) {
      this.listeners = [];
      this.listenerStatus = "";
      this.listenerMachine = machine;
    }
    const scan = { machine };
    this.scan = scan;
    cx.spawn(async (cx) => {
      let rows = [];
      let status = machine ? "No TCP listeners found" : "No other TCP listeners found";
      try {
        const result = machine
          ? await exec("sh", ["-c", REMOTE_SCAN], { on: machine, timeout: 4000 })
          : await exec("/usr/sbin/lsof", LSOF_ARGS, { timeout: 4000 });
        const firstBreak = result.stdout.indexOf("\n");
        const format = machine ? result.stdout.slice(0, firstBreak) : "lsof";
        const body = machine ? result.stdout.slice(firstBreak + 1) : result.stdout;
        const emptyLsof = format === "lsof" && result.code === 1 &&
          !body.trim() && !result.stderr.trim();
        if (machine && result.code === 127 && !result.stdout) {
          status = "Install ss or lsof on " + machine + " to list TCP listeners";
        } else if ((result.code === 0 || emptyLsof) && format === "lsof") {
          rows = parseListeners(body);
        } else if (result.code === 0 && format === "ss") {
          rows = parseSs(body);
        } else {
          throw new Error("Could not list listeners");
        }
      } catch {
        status = machine
          ? "Could not list TCP listeners on " + machine
          : "Could not list local TCP listeners";
      }
      if (this.scan === scan) {
        this.scan = null;
        this.listeners = rows;
        this.listenerStatus = status;
        cx.notify();
      }
    });
  }
  selectMachine(machine, cx) {
    this.name = machine;
    this.error = "";
    this.scanListeners(cx);
    cx.notify();
  }
  create(cx) {
    const remote = this.remote.value().trim();
    if (
      !this.name ||
      !/^[1-9]\d{0,4}$/.test(remote) ||
      !/^[1-9]\d{0,4}$/.test(this.local.value().trim() || remote)
    ) {
      this.error = "Choose a machine and enter numeric ports.";
      cx.notify();
      return;
    }
    const args = [
      "start",
      this.name,
      remote,
      this.local.value().trim() || remote,
    ];
    const description = this.description.value().trim();
    if (description) args.push("--description", description);
    this.update(cx, args);
  }
  saveDescription(cx) {
    const row = this.editing;
    if (!row) return;
    this.update(
      cx,
      ["describe", String(row.local), this.editDescription.value().trim()],
      () => {
        if (this.editing === row) this.editing = null;
      },
    );
  }
  update(cx, args, onSuccess) {
    if (checking() || this.acting || (this.busy && !args)) return;
    if (args) {
      this.acting = true;
      this.generation++;
      this.error = "";
      cx.notify();
    }
    this.busy = true;
    const generation = this.generation;
    cx.spawn(async (cx) => {
      try {
        const invoke = async (args) => {
          const result = await exec(home() + "/.local/bin/herdr-ports", [
            ...args,
            "--json",
          ]);
          if (result.code !== 0) throw new Error(result.stderr.trim());
          return JSON.parse(result.stdout);
        };
        if (args) {
          await invoke(args);
          onSuccess?.();
        }
        const data = await invoke(["list"]);
        if (this.generation === generation) {
          this.data = data;
          if (args || this.loadError) this.error = "";
          this.loadError = false;
        }
      } catch (e) {
        if (this.generation === generation) {
          this.error = e.message;
          this.loadError = !args;
        }
      } finally {
        if (args) this.acting = false;
        this.busy = false;
        cx.notify();
      }
    });
  }
  render(cx) {
    const t = theme(),
      space = spaces().find((s) => s.active);
    if (!this.generation || this.space !== space?.id) {
      this.space = space?.id;
      this.name = space?.machine || null;
      this.generation = (this.generation || 0) + 1;
      this.error = "";
      this.refresh(cx);
    }
    const button = (id, text, fn, on = false) =>
      h_flex()
        .id(id)
        .px(8)
        .py(6)
        .rounded(6)
        .bg(on ? t.selected : t.raised)
        .text_color(on ? t.foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => fn(cx))
        .child(div().truncate().child(text));
    const section = (id, title, count, body) => {
      const key = "ports.collapsed." + id;
      const collapsed = shared(key) === true;
      return v_flex()
        .flex_none()
        .border(1)
        .border_color(t.border)
        .rounded(8)
        .bg(t.surface)
        .child(
          h_flex()
            .id("toggle-" + id)
            .items_center()
            .px(10)
            .py(8)
            .gap(8)
            .bg(t.selected)
            .rounded(7)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => {
              setShared(key, !collapsed);
              cx.notify();
            })
            .child(div().w(12).child(collapsed ? "▸" : "▾"))
            .child(div().flex_1().font_weight(650).child(title))
            .child(div().px(6).rounded(4).bg(t.chrome).child(String(count))),
        )
        .when(!collapsed, (el) =>
          el.child(body(v_flex().p(6).gap(6))),
        );
    };
    const input = (state) =>
      h_flex()
        .flex_1()
        .min_w(0)
        .h(34)
        .px(8)
        .rounded(6)
        .bg(t.raised)
        .child(
          Input.new(state)
            .flex_1()
            .h_full()
            .text_size(13)
            .text_color(t.foreground),
        );
    const selected = this.data.machines.find((m) => m.name === this.name);
    const rows = this.data.rows;
    const forwardedPorts = new Set(
      rows.filter((row) => row.state === "Listening").map((row) => row.local),
    );
    const listeners = this.name ? this.listeners : this.listeners.filter(
      (row) => !(
        row.command === "ssh" &&
        row.address === "127.0.0.1" &&
        forwardedPorts.has(row.port)
      ),
    );
    const forwards = filterList(rows, this.forwardSearch, (row) =>
      [row.description, "http://127.0.0.1:" + row.local + "/", row.name + ":" + row.remote, row.state].join(" "),
    );
    const listening = filterList(listeners, this.listenerSearch, (row) =>
      "http://" + row.host + ":" + row.port + "/ " + row.command + " PID " + row.pid,
    );
    const searchField = (id, state, query) =>
      h_flex()
        .gap(6)
        .items_center()
        .child(input(state))
        .when(!!query, (el) =>
          el.child(button("clear-" + id + "-search", "Clear", (cx) => {
            state.set_value("");
            cx.notify();
          })),
        );
    return v_flex()
      .size_full()
      .bg(t.chrome)
      .p(12)
      .gap(10)
      .text_color(t.foreground)
      .text_size(13)
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().font_weight(600).child("Port forwarding"))
          .child(
            button("refresh", "Refresh", (cx) => {
              this.error = "";
              this.refresh(cx);
            }),
          ),
      )
      .child(
        h_flex()
          .flex_wrap()
          .gap(4)
          .child(button("host-local", "This Mac", (cx) => this.selectMachine(null, cx), !this.name))
          .children(
            this.data.machines.map((m) =>
              button(
                "host-" + m.name,
                m.name,
                (cx) => this.selectMachine(m.name, cx),
                m === selected,
              ),
            ),
          ),
      )
      .when(!!selected, (el) =>
        el.child(
          h_flex()
            .items_center()
            .child(div().flex_1().text_color(t.muted).child(selected.state))
            .child(
              button(
                "agents",
                "Agent requests · " + (selected.allowed ? "On" : "Off"),
                (cx) =>
                  this.update(cx, [
                    selected.allowed ? "deny" : "allow",
                    selected.name,
                  ]),
                selected.allowed,
              ),
            ),
        ),
      )
      .when(!!this.name, (el) =>
        el.child(
          h_flex()
            .gap(6)
            .items_center()
            .child(input(this.remote))
            .child(input(this.local))
            .child(button("start", "Forward", (cx) => this.create(cx), true)),
        ).child(h_flex().child(input(this.description))),
      )
      .when(!!(this.error || this.acting || this.name), (el) =>
        el.child(
          div().text_color(t.muted).child(
            this.error ||
              (this.acting ? "Updating…" : "Forwards open on this Mac via 127.0.0.1"),
          ),
        ),
      )
      .when(!!selected?.allowed, (el) =>
        el.child(
          button("request", "Copy remote agent command", (cx) => {
            const port = this.remote.value().trim() || "8080";
            const local = this.local.value().trim() || port;
            if (!/^[1-9]\d{0,4}$/.test(port) || !/^[1-9]\d{0,4}$/.test(local))
              return;
            const description = this.description.value().trim()
              .replaceAll("'", "'\\''");
            cx.write_to_clipboard(
              '~/.local/bin/hc label "$HC_TERMINAL_ID" ports=request forward=' +
                port +
                ":" +
                local +
                " 'port-description=" + description + "' port-result=",
            );
          }),
        ),
      )
      .child(
        v_flex()
          .id("ports-list")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .gap(12)
          .child(
            section("forwards", "Active forwards", forwards.count, (body) =>
              body
                .when(forwards.showSearch, (el) =>
                  el.child(searchField("forward", this.forwardSearch, forwards.query)),
                )
                .when(!forwards.matches.length, (el) =>
                  el.child(div().text_color(t.muted).child(
                    rows.length ? "No matching forwards" : "No active forwards",
                  )),
                )
                .children(
                  forwards.matches.map((row) => {
                    const url = "http://127.0.0.1:" + row.local;
                    const editing =
                      this.editing?.local === row.local &&
                      this.editing?.name === row.name &&
                      this.editing?.remote === row.remote;
                    return v_flex()
                      .p(10)
                      .gap(6)
                      .bg(t.chrome)
                      .rounded(6)
                      .flex_none()
                      .when(!!row.description, (el) =>
                        el.child(
                          div().font_weight(600).truncate().child(row.description),
                        ),
                      )
                      .child(
                        div()
                          .text_color(row.description ? t.muted : t.foreground)
                          .child(
                            "Mac :" + row.local + " → " + row.name + ":" + row.remote,
                          ),
                      )
                      .child(
                        div()
                          .text_color(t.muted)
                          .child(row.state + (row.agent ? " · Agent" : "")),
                      )
                      .when(editing, (el) =>
                        el.child(
                          h_flex()
                            .gap(4)
                            .items_center()
                            .child(input(this.editDescription))
                            .child(
                              button(
                                "save-label-" + row.local,
                                "Save",
                                (cx) => this.saveDescription(cx),
                                true,
                              ),
                            )
                            .child(
                              button("cancel-label-" + row.local, "Cancel", (cx) => {
                                this.editing = null;
                                cx.notify();
                              }),
                            ),
                        ),
                      )
                      .child(
                        h_flex()
                          .flex_wrap()
                          .gap(4)
                          .when(row.state === "Listening", (el) =>
                            el
                              .child(
                                button(
                                  "open-" + row.local,
                                  "Open",
                                  (cx) => cx.open_url(url),
                                  true,
                                ),
                              )
                              .child(
                                button("copy-" + row.local, "Copy URL", (cx) =>
                                  cx.write_to_clipboard(url),
                                ),
                              ),
                          )
                          .when(!editing, (el) =>
                            el.child(
                              button(
                                "label-" + row.local,
                                row.description ? "Rename" : "Add label",
                                (cx) => {
                                  this.editing = row;
                                  this.editDescription.set_value(row.description || "");
                                  cx.notify();
                                },
                              ),
                            ),
                          )
                          .child(
                            button("stop-" + row.local, "Stop", (cx) =>
                              this.update(cx, ["stop", String(row.local)]),
                            ),
                          ),
                      );
                  }),
                )
            ),
          )
          .child(
            section("listeners", "Listening on " + (this.name || "this Mac"), listening.count, (body) =>
              body
                .when(listening.showSearch, (el) =>
                  el.child(searchField("listener", this.listenerSearch, listening.query)),
                )
                .when(!listening.matches.length, (el) =>
                  el.child(
                    div().text_color(t.muted).child(
                      listeners.length
                        ? "No matching listeners"
                        : this.listenerStatus || "Checking TCP listeners…",
                    ),
                  ),
                )
                .children(
                  listening.matches.map((row) => {
                    const endpoint = (this.name ? row.address : row.host) + ":" + row.port;
                    const url = "http://" + endpoint;
                    return v_flex()
                      .p(8)
                      .gap(4)
                      .bg(t.chrome)
                      .rounded(6)
                      .flex_none()
                      .child(
                        div().font_weight(600).child(
                          endpoint + (row.address === "*" ? " · All interfaces" : ""),
                        ),
                      )
                      .child(
                        div().truncate().text_color(t.muted).child(
                          row.pid
                            ? (row.command ? row.command + " · " : "") + "PID " + row.pid
                            : "Process unavailable",
                        ),
                      )
                      .when(!!this.name, (el) =>
                        el.child(
                          h_flex().child(
                            button("use-port-" + row.id, "Use port", (cx) => {
                              this.remote.set_value(String(row.port));
                              cx.notify();
                            }),
                          ),
                        ),
                      )
                      .when(!this.name && !row.host.includes("%"), (el) =>
                        el.child(
                          h_flex()
                            .flex_wrap()
                            .gap(4)
                            .child(
                              button("local-open-" + row.id, "Open HTTP", (cx) =>
                                cx.open_url(url),
                              ),
                            )
                            .child(
                              button("local-copy-" + row.id, "Copy URL", (cx) =>
                                cx.write_to_clipboard(url),
                              ),
                            ),
                        ),
                      );
                  }),
                )
            ),
          ),
      );
  }
}
