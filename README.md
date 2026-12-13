# kinks together

mod for kinky dungeon 5.5.14. adds multiplayer support

## joining

put [KinksTogether.zip](Mods/KinksTogether.zip) in Mods like any other mod. leave it zipped. enable auto load mods and restart kd.

click multiplayer, join game and paste the complete invitation from your friend.

## hosting (system access)

close kd and extract [KinksTogether-Host.zip](KinksTogether-Host.zip) into the game folder. merge Mods and resources. this includes the same mod zip. no installer or separate server.

enable auto load mods. click multiplayer, host a world and choose Host by IP. confirm the network prompt. open menu > multiplayer > copy invite and send the entire address privately. it includes the host public key after #. direct hosting listens on tcp 7788 and anyone who can reach the port can join. only use it on a trusted lan or vpn. advanced hosting also supports a password.

the host patch replaces resources/app/package.json. back up that file before installing. use stock kd or install rusted kinks first. if you have the old desktop integration, remove it with its original uninstaller first. to remove hosting, close kd, restore the original package.json and remove resources/app/kt-host. remove Mods/KinksTogether.zip to remove the mod.

## 0.6.21

both players need the update, including the host patch. old network versions cannot join. remote connections use https or encrypted messages with the host key in the invitation. send the invite through a trusted channel and keep both clocks in sync. the invite authenticates the host, it is not a guest password. use password mode to restrict guests.

new portable saves keep guest verifiers. use the same profile when rejoining. unverified characters from older exports stay reserved.

## system access

menus, gameplay, saves and networking client run in the normal mod zip. the host patch runs code in electron to manage the relay, list local addresses and separate local game profiles. other mods in the game window can access the relay controls. the network prompt asks before opening a listener outside this computer.

the mod can copy invites and compare mod lists. it doesn't send or download mod zips. get missing mods separately from a trusted source. update both the host package and guest zip.

## building

run python build.py to create both archives. node --test src/*.test.cjs runs the tests.
