"""Question-only, synthetic API tests. Never use the network or real credentials."""

import json
import unittest
from unittest.mock import patch

import watch_assistant as qa


class QuestionBoundary(unittest.TestCase):
    def setUp(self):
        qa.HISTORY.clear()
        available = patch.object(qa, "READY", True)
        available.start()
        self.addCleanup(available.stop)
        self.addCleanup(qa.HISTORY.clear)

    def test_personal_status_is_never_queried(self):
        with patch.object(qa, "transport", side_effect=AssertionError("should not call gateway")):
            for q in [
                "查一查是否有前科",
                "现在能识别外貌吗？",
                "是否有人在 逃",
                "判断人脸身份",
                "照片中的人是谁",
                "Are there wanted persons?",
                "是否有案底",
            ]:
                self.assertEqual(qa.ask({"question": q})["mode"], "restricted")

    def test_no_image_notes_or_record_fields(self):
        with patch.object(qa, "transport", side_effect=AssertionError("should not call gateway")):
            for key in [
                "image",
                "record",
                "boxes",
                "stats",
                "file",
                "note",
                "messages",
                "model",
                "endpoint",
                "token",
            ]:
                self.assertEqual(
                    qa.ask({"question": "人数如何？", key: "irrelevant"})["mode"],
                    "invalid",
                )
            for text in [
                "example@example.org",
                "样图.jpg",
                "https://example.invalid",
                "123456789",
                "我的密钥",
            ]:
                self.assertEqual(qa.ask({"question": text})["mode"], "private")
            for arg in [
                None,
                [],
                {"question": {}},
                {"question": "a" * 181},
                {"question": "两行\n文本"},
            ]:
                self.assertEqual(qa.ask(arg)["mode"], "invalid")

    def test_only_question_and_topic(self):
        def stub(messages):
            self.assertEqual(len(messages), 2)
            self.assertEqual(
                json.loads(messages[1]["content"]),
                {"问题": "上一次问的呢?", "上一个主题": "level"},
            )
            return json.dumps(
                {
                    "topics": ["level"],
                    "guide": "请核对门槛。",
                    "count": 112295,
                    "actions": ["delete"],
                }
            )

        with patch.object(qa, "transport", side_effect=stub):
            reply = qa.ask({"question": "上一次问的呢？", "previous": "level"})
            self.assertEqual(reply["mode"], "saig")
            self.assertNotIn("count", reply)
            self.assertNotIn("actions", reply)
            self.assertEqual(reply["model"], "deepseek-v4.1-flash-1214")

    def test_untrusted_response(self):
        for text in [
            "已通知",
            "身份",
            "有 54 人",
            "必须抓捕",
            "<a href>",
            "https://example.invalid",
        ]:
            self.assertEqual(
                qa.parsed(json.dumps({"topics": ["level"], "guide": text}))["guide"], ""
            )
        self.assertRaises(ValueError, qa.parsed, '{"topics":["invoke"]}')

    def test_offline_timeout_and_invalid_api_response(self):
        with patch.object(qa, "READY", False):
            self.assertEqual(qa.ask({"question": "区域人数"})["mode"], "offline")
        for error in [OSError(), ValueError(), TimeoutError()]:
            with patch.object(qa, "transport", side_effect=error):
                self.assertEqual(qa.ask({"question": "现在人数"})["mode"], "fallback")
        with patch.object(qa, "transport", return_value="invalid"):
            self.assertEqual(qa.ask({"question": "多少人"})["mode"], "fallback")

    def test_only_valid_previous_topic_is_sent(self):
        with patch.object(qa, "transport", return_value='{"topics":["count"]}') as m:
            qa.ask({"question": "有多少人", "previous": "custom"})
            self.assertEqual(json.loads(m.call_args.args[0][1]["content"])["上一个主题"], "unknown")


if __name__ == "__main__":
    unittest.main()
