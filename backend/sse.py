import asyncio
import json
from typing import Dict, List
import logging

log = logging.getLogger("invest")

class SSEBroadcaster:
    def __init__(self):
        self.rooms: Dict[str, List[asyncio.Queue]] = {}
        self.loop = None

    def set_loop(self, loop):
        self.loop = loop

    def connect(self, room_code: str) -> asyncio.Queue:
        queue = asyncio.Queue()
        if room_code not in self.rooms:
            self.rooms[room_code] = []
        self.rooms[room_code].append(queue)
        return queue

    def disconnect(self, room_code: str, queue: asyncio.Queue):
        if room_code in self.rooms:
            self.rooms[room_code].remove(queue)
            if not self.rooms[room_code]:
                del self.rooms[room_code]

    async def _broadcast_async(self, room_code: str, data: dict):
        if room_code in self.rooms:
            message = f"data: {json.dumps(data)}\n\n"
            for queue in self.rooms[room_code]:
                await queue.put(message)

    def broadcast(self, room_code: str, data: dict):
        if self.loop and self.loop.is_running():
            asyncio.run_coroutine_threadsafe(self._broadcast_async(room_code, data), self.loop)

broadcaster = SSEBroadcaster()
