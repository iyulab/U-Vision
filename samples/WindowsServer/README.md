# The engine on a Windows server, without Docker

`U-Vision-<version>-win-x64.zip` (an asset of each release) holds the same engine as the container image `ghcr.io/iyulab/u-vision:<version>`,
with the .NET runtime inside. Nothing else has to be installed. This folder holds the scripts that are in the zip.

| File | What it is |
|---|---|
| `app\` (zip only) | the engine, `UVision.Api.exe` |
| `install.ps1` | installs or upgrades |
| `uninstall.ps1` | removes the program and the service, keeps the data |

## Install

In an elevated PowerShell, in the extracted folder:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\install.ps1                 # -Port 8080 -ProgramRoot 'C:\Program Files\U-Vision' -DataRoot 'C:\ProgramData\U-Vision'
```

It ends with `U-Vision <version> answers at http://127.0.0.1:8080/u-vision/`. The first admin PIN is set in the admin screen with the token
in `C:\ProgramData\U-Vision\data\admin-setup-token.txt`.

The engine runs as the Windows service `U-Vision` (shown as «U-Vision engine») under `LOCAL SERVICE`: it starts with the machine, before
anyone signs in, and again a few seconds after a crash. Start and stop it in the Services window or with `Start-Service` and `Stop-Service`.

## Settings

`C:\ProgramData\U-Vision\.env` holds the settings, with the same names as the container's environment variables (`VLM_PROVIDER`,
`VLM_ENDPOINT`, `VLM_MODEL`, `VLM_API_KEY`, `ADMIN_PIN`, ...). Only administrators and the engine can read it. A machine-wide environment
variable with the same name wins over the file, and the last line wins when a name is in the file twice. After a change, restart the service:

```powershell
Restart-Service U-Vision
```

A stopped engine stays stopped until the machine restarts. To keep it off after that too: `Set-Service U-Vision -StartupType Disabled`.

If it does not start, the reason is in the event log: `Application`, source `.NET Runtime`.

## Tablets need HTTPS

The engine answers only on this machine (`127.0.0.1`), because it has no accounts: whoever reaches it can inspect, read results and label.
Tablets need HTTPS for the camera. Put a reverse proxy with a certificate the tablets trust in front of it, such as IIS with Application
Request Routing or the YARP proxy of your own application, forward only `/u-vision/` and `/api/u-vision/`, and limit which addresses may call.
`samples/OnPrem` shows the same arrangement with nginx.

## Upgrade, go back, back up

- **Upgrade**: extract the new zip and run its `install.ps1` with the same parameters. Data and `.env` stay as they are.
  Version 0.12.0 ran the engine from a scheduled task; the upgrade replaces that task with the service.
- **Go back**: stop the service, rename `app.previous` to `app` in the program folder, start the service. To go back to 0.12.0, which cannot run as a
  service, run `uninstall.ps1` and then the `install.ps1` of 0.12.0; the data stays.
- **Back up**: stop the service (one process owns the data folder), copy `C:\ProgramData\U-Vision`, start it again.
- **Move to or from the container**: the data folder has the same format. Copy `data\` into the container's `/data` volume, or the other way
  round, with both engines stopped and at the same version.
