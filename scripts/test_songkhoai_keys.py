import unittest

from songkhoai_keys import assign_keys


class AssignKeys(unittest.TestCase):
    def test_keeps_real_keys(self):
        feats = [{"objectid": 1, "phanloai": "Đất sản xuất công nghiệp, kho bãi", "kyhieu": "CN-12"}]
        out = assign_keys(feats)
        self.assertEqual(out[0]["kyhieu"], "CN-12")
        self.assertFalse(out[0]["generated"])

    def test_generates_for_missing_with_suffix(self):
        feats = [
            {"objectid": 5, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": None},
            {"objectid": 2, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": ""},
        ]
        out = assign_keys(feats)
        self.assertEqual(sorted(f["kyhieu"] for f in out), ["CD-S01", "CD-S02"])
        self.assertTrue(all(f["generated"] for f in out))

    def test_numbering_follows_objectid(self):
        feats = [
            {"objectid": 9, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None},
            {"objectid": 3, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None},
        ]
        out = {f["objectid"]: f["kyhieu"] for f in assign_keys(feats)}
        self.assertEqual(out[3], "HT-S01")
        self.assertEqual(out[9], "HT-S02")

    def test_width_grows_with_count_so_keys_sort(self):
        feats = [{"objectid": i, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": None} for i in range(1, 104)]
        feats.append({"objectid": 500, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None})
        keys = {f["objectid"]: f["kyhieu"] for f in assign_keys(feats)}
        self.assertEqual(keys[1], "CD-S001")
        self.assertEqual(keys[103], "CD-S103")
        self.assertEqual(keys[500], "HT-S01")
        cd = [keys[i] for i in range(1, 104)]
        self.assertEqual(sorted(cd), cd)

    def test_no_collision_with_real_key(self):
        feats = [
            {"objectid": 1, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": "HT-S01"},
            {"objectid": 2, "phanloai": "Đất hạ tầng kỹ thuật", "kyhieu": None},
        ]
        with self.assertRaises(ValueError):
            assign_keys(feats)

    def test_water_not_a_lot(self):
        feats = [{"objectid": 1, "phanloai": "Sông, kênh", "kyhieu": "K-01"}]
        with self.assertRaises(ValueError):
            assign_keys(feats)

    def test_duplicate_objectid_rejected(self):
        feats = [
            {"objectid": 1, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": None},
            {"objectid": 1, "phanloai": "Đất cây xanh chuyên dụng", "kyhieu": None},
        ]
        with self.assertRaises(ValueError):
            assign_keys(feats)

    def test_unknown_category_rejected(self):
        feats = [{"objectid": 1, "phanloai": "Đất lạ", "kyhieu": None}]
        with self.assertRaises(ValueError):
            assign_keys(feats)


if __name__ == "__main__":
    unittest.main()
