# Kinks Together 0.6.24

Multiplayer for Kinky Dungeon 5.5.14. The host runs the world. Turns continue while someone is thinking or looking through a menu. Choose a slower turn speed on the host screen if you want more time.

## Play in a browser

**Already playing a web build of KD 5.5.14?** If that site allows mods, import [KinksTogether.zip](Mods/KinksTogether.zip) through its Mods screen and load it. The page needs to allow connections to your relay, browser storage and the game's script loader. For HTTPS pages use an HTTPS relay. Third-party hosts may restrict these features.

**Using your own installed game?** You can play in a browser without patching Electron.

1. Install Node.js 24. Extract [KinksTogether-Web.zip](KinksTogether-Web.zip) into a separate folder. Leave the smaller KinksTogether.zip inside it zipped.
2. Open a terminal in the extracted folder. Replace the example path with the folder containing your game executable and resources.

   ```sh
   node web.cjs "D:\Games\Kinky Dungeon"
   ```

3. Open http://127.0.0.1:7790/ in your browser and wait for **Loading Kinks Together** to disappear. Finish KD's normal first-time setup. Keep the terminal open. Press Ctrl+C after playing.
4. Use **Multiplayer → Join game** with a friend's invitation, or **Host new world** with a dedicated relay. For a room with a password choose **Join with room code**. Browser hosting always needs a relay. Follow **Dedicated relay** below.

This launcher serves your local game to your computer only. Send the multiplayer invitation to friends, not the launcher address. Each player needs their own copy of KD or a compatible hosted web build. No game assets are bundled. For KD 5.5.14 the launcher changes the browser response to use on-demand texture loading unless you enable Preload. It leaves installed files untouched.

**Keep the same browser profile, hostname and port.** The browser stores settings, outfits, saves and your player identity separately from desktop KD. Avoid private browsing for ongoing games. Two tabs share a profile, so use different browser profiles for two local players. New launcher profiles start with KD's smaller mobile textures to reduce memory use. You can change this in KD settings.

## Play with a friend

Use the same KD version, mod build and gameplay mods. Close KD before installing. Keep your existing settings, costumes and saves backed up.

| Who | What to install |
| --- | --- |
| Guest or host using an existing relay | Put [KinksTogether.zip](Mods/KinksTogether.zip) in the game's Mods folder. Leave it zipped. |
| Host running the relay in KD | Back up `resources/app/package.json`. Extract [KinksTogether-Host.zip](KinksTogether-Host.zip) beside the game executable. Merge Mods and resources. The guest mod is included. |
| Person running a separate relay | Extract [KinksTogether-Relay.zip](KinksTogether-Relay.zip) into its own folder. See **Dedicated relay** below. |

The host package replaces the Electron startup file and runs with your account permissions. Use stock KD or install Rusted Kinks first. Remove older desktop integration with its original uninstaller before switching. Other game mods can access relay controls. Only enable mods you trust.

On desktop, both players should enable **Auto Load Mods** and restart KD. If Multiplayer is missing, check that Mods contains exactly one copy of KinksTogether.zip and that KD loaded it.

### Host on a trusted LAN or VPN

1. Select **Multiplayer → Host new world** and finish character creation. For an existing game, load the world and choose **Menu → Multiplayer → Host this world**. **Host saved world** lists multiplayer saves.
2. Choose a turn speed, then **Host by invite → Start hosting**. The built-in relay listens on TCP 7788. Anyone who can reach that port can join. Use a password room if needed.
3. On the session screen, pick the LAN or VPN address your friend can reach. Click **Copy invite** and send the entire address privately, including the long key after `#`. Reopen this screen under **Menu → Multiplayer**.
4. Keep the game open. Use **Save party** or **Export party save** before closing.

### Join

Choose **Multiplayer → Join game**, paste the complete invitation and click **Join game**. A bare IP loses the host key.

Got a room code too? Paste the invitation, click **Join with room code**, enter your name, room code and password, then click **Join game**. Rejoin from the same local profile to reclaim your character.

### Password room on the host PC

Choose **Advanced hosting → Host on this computer**. Enter your name and a password of at least 12 characters. Leave **This computer only** unchecked for friends on other computers. Choose **Host game → Start hosting**. Send the guest all three items using **Copy invite**, **Copy room code** and **Copy password**.

## Dedicated relay

The relay handles connections. One player still needs to run KD as world host. Closing the host game stops simulation. The relay holds rooms in memory and does not store your party save.

1. Install Node.js 24 on the relay machine. Extract the relay archive and open a terminal in the folder containing server.cjs. No npm install is needed.
2. Replace the example IP with that machine's own reachable LAN or VPN address. Run this command and leave the terminal open.

   ```sh
   node server.cjs 192.168.1.25 7788
   ```

3. The terminal prints a relay invitation and a private hosting key. Give both to the world host privately. **Never give the private hosting key to guests.** For same-PC testing use `node server.cjs 127.0.0.1 7788`.
4. The world host opens the hosting screen and selects **Use a dedicated server**. With the guest zip alone the relay form is already open. Paste the full relay invitation and private hosting key into their separate fields. Choose a room password of at least 12 characters and click **Host game**.
5. Send guests the invitation, room code and room password from the session screen. They use **Join with room code**.
6. Save before stopping. Press Ctrl+C in the relay terminal to stop it. Restarting generates a new invitation and private hosting key.

### HTTPS for browser clients

If your relay has a DNS name and a trusted TLS certificate, pass the certificate chain, private key file and public hostname after the bind address and port. For example, with an address assigned to the relay machine, run

```sh
node server.cjs 192.168.1.25 7788 fullchain.pem privkey.pem relay.example.org
```

Use your real hostname and its matching certificate. Keep the private key file on the relay machine. Copy the printed HTTPS invitation in full. If the browser blocks a connection, check the certificate, site permissions and whether the game site allows connections to that relay. Browser clipboard access is optional. When copying is blocked, select the text in the manual copy dialog.

## Troubleshooting

- **Settings or costumes look empty.** Close all KD windows and reopen normally from the same OS account and installation, without extra launch flags. Older host builds could silently open a separate player profile while the first was busy. Back up the profile folders before trying recovery. On Windows check `%APPDATA%\Kinky Dungeon`, nearby `Kinky Dungeon - Player N` folders and the older `%LOCALAPPDATA%\KD-Multiplayer-Guest-0611`. Keep each folder intact. Avoid overwriting one with another.
- **Second window on one PC.** Start the primary game normally. For another player, run `.\KinkyDungeon.exe --kt-player=2` from PowerShell in the game folder. Numbers 2 through 8 select separate persistent profiles with their own costumes, settings and multiplayer identity. Reuse the same number each time. A busy profile now stops startup.
- **Cannot connect.** Confirm the host is still playing, check the selected adapter, LAN or VPN, TCP port and firewall permissions, and keep both clocks in sync. A 127.0.0.1 address works on the same computer only. Request a fresh invitation after restarting. If the game reports different mods, install matching copies separately.
- **Remove hosting.** Close KD, restore the backed-up package.json and remove resources/app/kt-host. Remove Mods/KinksTogether.zip to uninstall multiplayer. Leave your profile directories alone.

## Build

Run `python build.py` to create all four archives. Run `node --test src/*.test.cjs` for tests. The network protocol is unchanged from 0.6.22.
