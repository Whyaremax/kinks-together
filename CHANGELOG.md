# Changelog

## 0.6.22 - KD 5.5.14

- less garbage every frame, especially with inventory open
- same multiplayer protocol as 0.6.21

## 0.6.21 - KD 5.5.14

- use copy invite instead of sending a bare ip. update the host and guest together
- preserve guest seats on export and import
- limit incoming replies and pending connection requests
- changing an offered restraint requires fresh consent
- keep profile ids out of public rosters

## 0.6.20 - KD 5.5.14

- check packet fields on both sides before passing data to the game
- removed mod transfers. you still get the list of missing mods
- update both the host and guest files

## 0.6.19 - KD 5.5.14

- brought back host by ip. no separate server or installer
- guests just need the mod zip
- added a confirmation before opening a network port

## 0.6.18 - KD 5.5.14

- install it like any other mod zip
- removed the desktop installer and electron hooks
- moved hosting to a separate relay. join with the relay url, room code and password
- kept direct ip join for older compatible hosts

## 0.6.15 - KD 5.5.14

- Added multiplayer for Kinky Dungeon 5.5.14. Up to 8 players. Host by IP or join a friend from the main menu
- Removed the Party menu. Just click on the other player to give them stuff, help them out, guard or carry them. You can also drop stuff on the floor and have them pick it up
- Added a [!] next to their name when they ask you for something. Click on them or right click yourself to answer
- Fixed hosting with 2 games open on the same PC and a crash when returning to the menu
- Tested with 2 clients on the same PC. Haven't tested on separate PCs yet
