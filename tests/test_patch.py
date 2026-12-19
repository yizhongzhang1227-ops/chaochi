import unittest
import numpy as np
from patchcheck import confirm
from cropview import reconcile


class TestPatch(unittest.TestCase):
    def run_case(self, z, p):
        boxes = np.array([[0, 0, 1, 1, 0.7]])
        audit = {}
        r = confirm(np.ones((2, 3, 4)), boxes, np.array([p]), (np.zeros(4), z), audit)
        return r[0], audit

    def test_weak_does_not_invent_zero(self):
        score, audit = self.run_case(-4, 0.29)
        self.assertEqual(score, 0.29)
        self.assertTrue(audit["unsupported"])
        e = dict(total=1, flags=["weakPatch"], body=1, route="tiles", review=False)
        self.assertTrue(reconcile(dict(estimate=e), "present")["estimate"]["withheld"])

    def test_visual_support(self):
        self.assertGreater(self.run_case(2, 0.19)[0], 0.2)
        self.assertLess(self.run_case(-4, 0.1)[0], 0.1)

    def test_no_artificial_boxes(self):
        self.assertLess(self.run_case(20, 0.01)[0], 0.2)

    def test_context_required_to_remove(self):
        boxes = np.tile([0, 0, 1, 1, 0.7], (3, 1))
        scores = np.array([0.21, 0.22, 0.95])

        def refine(est):
            return confirm(
                np.ones((2, 3, 4)),
                boxes,
                scores,
                (np.zeros(4), -3),
                {"globalEstimate": est},
            )

        self.assertEqual(sum(refine(3) >= 0.2), 3)
        self.assertEqual(sum(refine(0.3) >= 0.2), 1)
