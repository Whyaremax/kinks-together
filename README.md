# kinks together

mod for kinky dungeon 5.5.14. adds multiplayer support

## joining

put [KinksTogether.zip](Mods/KinksTogether.zip) in Mods like any other mod. leave it zipped. enable auto load mods and restart kd.

click multiplayer, join game and enter your friend's ip.

## hosting (system access)

close kd and extract [KinksTogether-Host.zip](KinksTogether-Host.zip) into the game folder. merge Mods and resources. this includes the same mod zip. no installer or separate server.

enable auto load mods. click multiplayer, host a world and choose Host by IP. confirm the network prompt. direct hosting listens on tcp 7788 and anyone who can reach the port can join. only use it on a trusted lan or vpn. advanced hosting also supports a password.

the host patch replaces resources/app/package.json. back up that file before installing. use stock kd or install rusted kinks first. if you have the old desktop integration, remove it with its original uninstaller first. to remove hosting, close kd, restore the original package.json and remove resources/app/kt-host. remove Mods/KinksTogether.zip to remove the mod.

## system access

menus, gameplay, saves and networking client run in the normal mod zip. the host patch runs code in electron to manage the relay, list local addresses and separate local game profiles. other mods in the game window can access the relay controls. the network prompt asks before opening a listener outside this computer.

the mod can copy invites and compare mod lists. it doesn't send or download mod zips. get missing mods separately from a trusted source. update both the host package and guest zip.

## building

run python build.py to create both archives. node --test src/*.test.cjs runs the tests.
