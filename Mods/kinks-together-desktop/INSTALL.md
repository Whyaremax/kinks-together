# Kinks Together desktop integration

Adds **Multiplayer** directly to the original game's main menu:

- **Host new world** uses normal character creation, then starts a relay inside the game.
- **Host saved world** lists multiplayer worlds in the game's existing save slots.
- **Join game** accepts your friend's IPv4 address. Advanced join accepts a private invitation.

While playing, open **Menu → Multiplayer** to host the current world or join a friend. Use **Menu → Multiplayer** for connection details, sharing preferences and saves. **Save and leave multiplayer** returns you to the main menu.

Click a nearby teammate on the map to give, use or request items, offer help, guard or carry them. A **[!]** beside a name means they sent you a request. Click them to answer, or right-click yourself for outstanding requests and actions like getting down. Click outside to dismiss. You can also use the normal inventory **Drop** and ground **Pick Up** actions.

The game contains the client and relay after installation. You do not need to install Node.js, run a terminal server, or import an additional Kinks Together ZIP. Disable older separate Kinks Together ZIPs if you have them enabled.

If **Dungeon UI Themes v0.4.0** is installed, Multiplayer uses its menu layout,
and the Host, Join and Multiplayer controls follow the selected Rope & Dungeon or
Clean theme automatically. The UI mod ZIP needs no changes.

A world supports eight players online at once and up to 32 saved characters including the host. Leaving frees an online seat and keeps the character for rejoining. Use the same profile when returning. Back up your world before upgrading. Older versions cannot load rosters larger than eight.

## Windows

1. Close the game and extract this package into the game's **Mods** folder (or beside the game executable).
2. Double-click **install.cmd**. It finds the game automatically and shows **Installed 0.6.15. Restart game for effect.** and the install location, or **Installation failed**.
3. Restart the game and click **Multiplayer**.

The installer needs no PowerShell or separate Node.js installation: it uses the runtime already included in the game's Electron executable. Keep the extracted folder inside the game's Mods folder or beside its executable. It supports a writable, unpacked `resources/app` layout used by the reference desktop build and executable names matching `*kinky*dungeon*.exe`. `app.asar` packages must be unpacked first. The installer backs up the three launcher files it changes.

## Linux

Close the game, then run once:

```sh
sh install.sh /path/to/kinkydungeon
```

Restart the game and click **Multiplayer**. Subsequent hosting uses the game menu only.

## Playing

Choose **Host new world** or **Host saved world**, then **Host by IP**. Open **Menu → Multiplayer** to copy the host address. Your friend clicks **Join game**, enters that IP, and joins. The default port is 7788. The relay stops when the host leaves or closes the game.

Direct hosting lets anyone who can reach the relay join. Use **Advanced hosting** to create a password-protected room. Friends join it through **Advanced join** with its relay address, room code, and password.

Friends on another network need a reachable VPN/public address. Windows may ask you to allow the game through its firewall. The host keeps the save.

This update uses protocol 11: update every player and any separate relay.
Automatic hosting handles its private hosting key inside the game. Dedicated
servers print a **Server hosting key**; only their host enters it when
selecting **Use a dedicated server**. Friends only need the room invitation.
Use a VPN or an HTTPS relay for internet play; plain HTTP exposes connection
credentials and game traffic to observers on the network path.

## Removing the integration

Close the game. On Windows double-click **uninstall.cmd**. On Linux:

```sh
sh install.sh /path/to/kinkydungeon --uninstall
```

Uninstall removes only the integration blocks and its own files, preserving later unrelated edits. Original backups remain beside the launcher files. Game updates can replace the integration; run the installer again afterwards.

Tested on Windows with Kinky Dungeon **5.5.14**. This package contains only the multiplayer integration.
