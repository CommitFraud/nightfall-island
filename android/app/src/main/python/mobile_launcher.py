"""Run the game's existing Python server inside the installed Android app."""
import asyncio
import os
import sys
from types import SimpleNamespace


def update(root):
    sys.path.insert(0, root)
    import updater
    return updater.apply_on_start(root)


def serve(root, ready):
    import server

    async def run():
        args = SimpleNamespace(port=8000, game_port=8080, max=4, lan_bind="0.0.0.0",
                               worlds_dir=os.path.join(root, "worlds"), no_browser=True,
                               launcher_dir=None, startup_updates_only=True)
        launcher = server.Launcher(args)
        listener, launcher.port = await server.listen(launcher.handle, "127.0.0.1", args.port)
        try:
            async with listener:
                ready.accept(f"http://localhost:{launcher.port}/")
                await listener.serve_forever()
        finally:
            launcher.close_world()

    asyncio.run(run())
