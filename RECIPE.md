# Port Forwarding

See the TCP services listening on your Mac and forward a service from a connected Herdr machine.

![Port Forwarding in Herdr Desktop](preview.png)

## What you see

The panel shows a machine picker, inputs for the remote and Mac ports, an optional service label and cards for active forwards. Each card shows the endpoint and offers **Open**, **Copy URL**, **Stop** and a label control.

The machine picker controls the listener list. **This Mac** shows local TCP listeners. Selecting a remote machine lists its TCP listeners through Herdr Core using `ss` or `lsof`. The list refreshes every five seconds and shows process names and PIDs when available. **Use port** fills the forwarding form from a remote listener. Click **Forward** to create the tunnel. **Active forwards** shows tunnels across all machines.

Click either list header to collapse or expand its list. Herdr remembers each setting. Each section shows search when it has four or more entries. Search forwards by label, machine, address or port, and listeners by port, address, process name or PID.

## How it behaves

Leave the Mac port blank to use the same number. When forwarding a second service on that remote port, choose a different Mac port. Stop closes the forward and leaves the remote app running.

## Built from

Install `mods/ports/`. Add a block to a personal layout. Put it inside your panel stack and add a control to select it, or attach it as a regular block.

```json
{"id":"ports","type":"block","content":{"mod":"ports"}}
```

The panel calls `~/.local/bin/herdr-ports`. On the Mac, copy the CLI from this repo and start its service in a terminal.

```sh
mkdir -p "$HOME/.local/bin"
cp -n herdr-ports "$HOME/.local/bin/herdr-ports"
chmod u+x "$HOME/.local/bin/herdr-ports"
HERDR_PORTS_SERVICE=1 "$HOME/.local/bin/herdr-ports" --serve
```

If the destination already contains a CLI, compare it before replacing it. The service must stay running while tunnels are in use. It calls OpenSSH and communicates with the panel over a private Unix socket.

## Watch out

Use macOS, Node 22.13+, OpenSSH and `hc`. Set up Herdr machines with noninteractive SSH entries and accepted host keys. SSH binds to IPv4 loopback on the Mac and uses the remote machine's own loopback address. Agent requests can be enabled per machine. Turn them on only for machines you trust. The mod does not need to rewrite agent instructions to forward ports manually.

## Done when

Run `herdr-app check ~/.config/herdr-app/mods/ports`. Start a disposable HTTP server on your Mac and check that its port appears in **Listening on this Mac**. Stop it and confirm the entry disappears. Start a disposable HTTP service on a connected machine and select that machine to find the service in its listener list. Forward it to an unused Mac port, visit the loopback URL, edit its label and stop the forward. Check the remote HTTP service still answers.
