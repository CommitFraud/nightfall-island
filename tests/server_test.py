import unittest
from unittest.mock import Mock

from server import PROTOCOL, Server, clean_state, make_code


class RoomTests(unittest.TestCase):
    def setUp(self):
        world = Mock()
        world.name = "Test Island"
        world.time_of_day.return_value = 0.46
        self.room = Server(world, 4)

    def client(self, name, **changes):
        player = Mock(id=0, name=None, address="127.0.0.1", state=None, ready=False)
        # Mock's name argument configures the mock itself, not the client field.
        player.name = None
        self.room.clients.add(player)
        message = {"v": PROTOCOL, "name": name, "password": self.room.password, "seed": self.room.map_seed}
        return player, self.room.join(player, {**message, **changes})

    def messages(self, client):
        return [call.args[0] for call in client.send.call_args_list]

    def test_lobby_requires_matching_map_and_distinct_names(self):
        wrong, joined = self.client("Wrong", seed=self.room.map_seed ^ 1)
        self.assertFalse(joined)
        self.assertEqual(self.messages(wrong)[-1]["t"], "denied")
        _, joined = self.client("Scout")
        self.assertTrue(joined)
        _, joined = self.client("scout")
        self.assertFalse(joined)

    def test_ready_start_live_timer_and_host_quit(self):
        host, _ = self.client("Host")
        guest, _ = self.client("Guest")
        self.room.message(host, {"t": "start"})
        self.assertFalse(self.room.started)
        self.room.message(guest, {"t": "ready", "ready": True})
        self.room.message(host, {"t": "start"})
        self.assertTrue(self.room.started)
        self.assertFalse(self.client("Late")[1])
        self.room.message(host, {"t": "sim", "rt": 55, "r": 2, "surge": False})
        self.assertEqual(self.messages(guest)[-1]["rt"], 55)
        self.room.drop(host)
        self.assertTrue(self.room.ended)
        self.assertTrue(any(message["t"] == "ended" for message in self.messages(guest)))
        self.assertFalse(self.client("Host")[1])

    def test_gate_rules_and_authority(self):
        host, _ = self.client("Host")
        guest, _ = self.client("Guest")
        guest.ready = True
        self.room.message(host, {"t": "start"})
        self.room.message(guest, {"t": "gate", "i": 5})
        self.room.message(guest, {"t": "gate", "i": 4})
        self.assertEqual(self.room.gates, [4])
        self.room.message(guest, {"t": "over"})
        self.assertFalse(self.room.ended)
        self.room.message(host, {"t": "over"})
        self.assertTrue(self.room.ended)

    def test_weapon_state_and_code(self):
        for weapon in ("pistol", "marshal", "courier", "breach", "sentinel", "surveyor"):
            with self.subTest(weapon=weapon):
                self.assertEqual(clean_state({"p": [0, 0, 0], "w": weapon})["w"], weapon)
        self.assertNotEqual(make_code("127.0.0.1", 8171, "abcd12"),
                            make_code("127.0.0.1", 8171, "abcd13"))


if __name__ == "__main__":
    unittest.main()
