"""Pure tests of room discovery (no Home Assistant needed)."""

from custom_components.avantium.core.discovery import (
    AreaInfo,
    Confidence,
    EntityInfo,
    Level,
    Role,
    Source,
    capabilities,
    classify,
    discover,
    role_map,
    room_checks,
    slugify,
)


def ent(entity_id, name, area="prime", labels=(), device_class=None, platform="demo", **attrs):
    return EntityInfo(
        entity_id=entity_id, registry_id=f"r_{entity_id}", name=name, area_id=area,
        labels=frozenset(labels), device_class=device_class, platform=platform, attributes=attrs,
    )


def test_slugify_matches_ha_label_ids():
    assert slugify("AVANTIUM · Pièce gérée") == "avantium_piece_geree"


def test_label_wins_over_name():
    c = classify(ent("light.lampe_chevet", "Lampe chevet", labels={"avantium_light_ceiling"}))
    assert (c.role, c.source, c.confidence) == (Role.CEILING, Source.LABEL, Confidence.SURE)


def test_label_created_by_avantium_is_recognised():
    c = classify(ent("light.x", "X", labels={slugify("AVANTIUM · Chevet")}))
    assert c.role is Role.BEDSIDE and c.source is Source.LABEL


def test_excluded_label():
    c = classify(ent("light.x", "Plafonnier", labels={"avantium_excluded"}))
    assert c.excluded and c.role is None


def test_name_suggestions():
    assert classify(ent("light.a", "Chevet gauche")).role is Role.BEDSIDE
    assert classify(ent("light.b", "Ruban LED")).role is Role.AMBIENT
    assert classify(ent("light.c", "Plafonnier salon")).confidence is Confidence.SURE
    lamp = classify(ent("light.d", "Lampe"))
    assert lamp.role is Role.AMBIENT and lamp.confidence is Confidence.CHECK


def test_switches():
    assert classify(ent("switch.prise_lampe", "Prise lampe")).confidence is Confidence.CHECK
    plain = classify(ent("switch.prise", "Prise TV"))
    assert plain.role is None and plain.confidence is Confidence.ASK


def test_sensors_and_covers():
    assert classify(ent("binary_sensor.radar", "Radar", device_class="occupancy")).confidence is Confidence.SURE
    assert classify(ent("binary_sensor.pir", "PIR", device_class="motion")).confidence is Confidence.CHECK
    assert classify(ent("sensor.lux", "Lux", device_class="illuminance")).role is Role.ILLUMINANCE
    assert classify(ent("cover.volet", "Volet", device_class="shutter")).role is Role.COVER
    assert classify(ent("cover.garage", "Garage", device_class="garage")).role is None
    assert classify(ent("binary_sensor.porte", "Porte", device_class="door")).role is Role.OPENING
    assert classify(ent("binary_sensor.fenetre", "Fenêtre", device_class="window")).role is Role.OPENING
    assert classify(ent("lock.entree", "Serrure entrée")).role is Role.LOCK


def test_capabilities():
    caps = capabilities(ent("light.a", "A", supported_color_modes=["color_temp", "hs"],
                            min_color_temp_kelvin=2200, max_color_temp_kelvin=6500, effect_list=["a", "b"]))
    assert caps == ("Blanc 2200–6500 K", "Couleur", "2 effets")
    assert "Pas de blanc réglable" in capabilities(ent("light.b", "B", supported_color_modes=["hs"]))
    assert capabilities(ent("cover.v", "V", supported_features=15)) == ("Position 0–100", "Stop")


def test_discover_groups_and_skips():
    areas = [AreaInfo("prime", "PRIME", frozenset({"avantium_managed"})), AreaInfo("hub", "HUB")]
    entities = [
        ent("light.chevet", "Chevet"),
        ent("sensor.temp", "Température", device_class="temperature"),  # useless
        ent("sensor.avantium_x", "AVANTIUM", platform="avantium"),  # our own
        ent("light.nowhere", "Lampe", area=None),
        ent("light.hub", "Plafonnier", area="hub"),
    ]
    rooms = discover(areas, entities)
    assert [r.area.id for r in rooms] == ["prime", "hub"]
    assert rooms[0].managed and [e.entity.entity_id for e in rooms[0].equipment] == ["light.chevet"]


def test_checks_and_role_map():
    areas = [AreaInfo("prime", "PRIME", frozenset({"avantium_managed", "avantium_bedroom"}))]
    rooms = discover(areas, [ent("light.chevet", "Chevet")])
    checks = room_checks(rooms[0])
    assert checks[0].level is Level.BLOCKING
    assert role_map(rooms[0]) == {}

    rooms = discover(areas, [
        ent("light.chevet", "Chevet", labels={"avantium_light_bedside"},
            supported_color_modes=["color_temp"], min_color_temp_kelvin=2200, max_color_temp_kelvin=6500),
        ent("binary_sensor.radar", "Radar", labels={"avantium_presence"}, device_class="occupancy"),
        ent("cover.volet", "Volet", labels={"avantium_cover"}, supported_features=15),
    ])
    checks = room_checks(rooms[0])
    assert [c.level for c in checks] == [Level.OK]
    assert role_map(rooms[0]) == {
        "r_light.chevet": "bedside", "r_binary_sensor.radar": "presence", "r_cover.volet": "cover",
    }
