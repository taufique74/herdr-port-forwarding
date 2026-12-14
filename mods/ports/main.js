import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, spaces, checking, exec, home, shared, setShared } from "herdr";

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
    this.listenerSearch = InputState.new({ placeholder: "Search local listeners" });
    this.listenerSearch.on("change", (_e, cx) => cx.notify());
    this.listeners = [];
    if (!checking()) cx.timer.every(5000, (cx) => this.refresh(cx));
  }
  refresh(cx) {
    this.update(cx);
    if (checking() || this.scanning) return;
    this.scanning = true;
    cx.spawn(async (cx) => {
      try {
        const result = await exec(
          "/usr/sbin/lsof",
          ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcnt"],
          { timeout: 4000 },
        );
        // lsof returns 1 with no output if there are no matching sockets.
        if (
          result.code !== 0 &&
          !(result.code === 1 && !result.stdout.trim() && !result.stderr.trim())
        ) {
          throw new Error("lsof could not list listeners");
        }
        this.listeners = parseListeners(result.stdout);
        this.listenerStatus = "No other TCP listeners found";
      } catch {
        this.listeners = [];
        this.listenerStatus = "Could not list local TCP listeners";
      } finally {
        this.scanning = false;
        cx.notify();
      }
    });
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
          if (!data.machines.some((m) => m.name === this.name))
            this.name = data.machines[0]?.name;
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
      this.name = space?.machine || this.data.machines[0]?.name;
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
    const listeners = this.listeners.filter(
      (row) => !(
        row.command === "ssh" &&
        row.address === "127.0.0.1" &&
        forwardedPorts.has(row.port)
      ),
    );
    const query = this.listenerSearch.value().trim().toLowerCase();
    const terms = query ? query.split(/\s+/) : [];
    const filtered = query
      ? listeners.filter((row) => {
          const details = (
            "http://" + row.host + ":" + row.port + "/ " + row.command + " PID " + row.pid
          ).toLowerCase();
          return terms.every((term) => details.includes(term));
        })
      : listeners;
    const listenerCount = query ? filtered.length + "/" + listeners.length : listeners.length;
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
          .children(
            this.data.machines.map((m) =>
              button(
                "host-" + m.name,
                m.name,
                (cx) => {
                  this.name = m.name;
                  this.error = "";
                  cx.notify();
                },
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
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(input(this.remote))
          .child(input(this.local))
          .child(button("start", "Forward", (cx) => this.create(cx), true)),
      )
      .child(h_flex().child(input(this.description)))
      .child(
        div()
          .text_color(t.muted)
          .child(
            this.error ||
              (this.acting
                ? "Updating…"
                : "Only this Mac can connect via 127.0.0.1"),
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
            section("forwards", "Active forwards", rows.length, (body) =>
              body
                .when(!rows.length, (el) =>
                  el.child(div().text_color(t.muted).child("No active forwards")),
                )
                .children(
                  rows.map((row) => {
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
            section("listeners", "Listening on this Mac", listenerCount, (body) =>
              body
                .child(
                  h_flex().gap(6).items_center()
                    .child(input(this.listenerSearch))
                    .when(!!query, (el) =>
                      el.child(button("clear-listener-search", "Clear", (cx) => {
                        this.listenerSearch.set_value("");
                        cx.notify();
                      })),
                    ),
                )
                .when(!filtered.length, (el) =>
                  el.child(
                    div().text_color(t.muted).child(
                      listeners.length
                        ? "No matching listeners"
                        : this.listenerStatus || "Checking local TCP listeners…",
                    ),
                  ),
                )
                .children(
                  filtered.map((row) => {
                    const endpoint = row.host + ":" + row.port;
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
                          (row.command ? row.command + " · " : "") + "PID " + row.pid,
                        ),
                      )
                      .when(!row.host.includes("%"), (el) =>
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
