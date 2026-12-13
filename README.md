# kinks together

mod for kinky dungeon. adds multiplayer support

## usage

put [KinksTogether.zip](Mods/KinksTogether.zip) in Mods like any other mod. leave it zipped. enable auto load mods and restart kd.

use a clean copy of kd 5.5.14 if you still have the old desktop integration installed. the zip doesn't undo those changes.

## multiplayer

the game mod runs in kd. the server runs separately. only one person needs to run the server.

with node.js 22 installed, run `node src/server.cjs` from this repo for two games on the same computer. for a trusted lan, pass the server computer's lan address, e.g. `node src/server.cjs 192.168.1.25`. the server uses plain http on port 7788. keep it off the public internet.

host a world from multiplayer. enter the relay url (e.g. http://192.168.1.25:7788) and the hosting key printed by the server. keep the key private.

your friend clicks join game and enters the same relay url, room code and room password. don't reuse a personal password.

click on your friend to give them stuff or help them out. or just drop it on the floor and let them pick it up

## system access

the mod uses kd's normal mod loader, game saves, browser storage and network requests to the relay. it can copy invites and offer manual downloads of missing mods. only share mods you have permission to share. the separate server listens for connections. no electron patch or desktop installer.
