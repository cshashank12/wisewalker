import pytest
from app.domain.types import ExerciseCategory, IntensityZone
from app.domain.met_engine import (
    EXERCISE_CATALOG,
    calculate_session_metrics,
    classify_intensity,
    estimate_cadence_spm,
    get_catalog_item,
    resolve_exercise_met,
    walking_met,
)

def test_catalog_contains_ten_spec_exercises():
    assert len(EXERCISE_CATALOG) == 10
    slugs = {item.slug for item in EXERCISE_CATALOG}
    assert slugs == {
        "walk_stroll", "walk_steady", "walk_brisk", "walk_power", "walk_indoor",
        "stair_snack", "air_squats", "soleus_calf", "standing_march", "desk_mobility",
    }

def test_walking_met_matches_compendium_anchors_and_incline():
    assert walking_met(3.5) == 2.7
    assert walking_met(4.5) == 3.3
    assert walking_met(5.4) == 4.3
    assert walking_met(6.4) == 5.0
    assert walking_met(5.4, incline_pct=5.0) > walking_met(5.4, incline_pct=0.0)
    assert walking_met(9.0) > 8.0  # ACSM running branch > 7.5 km/h

def test_cadence_and_intensity_zones():
    assert estimate_cadence_spm(3.5) == 86
    assert estimate_cadence_spm(5.4) == 116
    assert classify_intensity(2.7) == IntensityZone.LIGHT
    assert classify_intensity(4.3) == IntensityZone.MODERATE
    assert classify_intensity(8.0) == IntensityZone.VIGOROUS

def test_session_metrics_match_spec_78kg_brisk_walk():
    met_min, kcal, min_per_100 = calculate_session_metrics(4.3, 78.0, 10.0)
    assert met_min == 43.0
    assert kcal == 55.9
    assert min_per_100 == 17.9

def test_resolve_exercise_met_handles_default_speed_override_and_custom_slug():
    # Review Focus #3: walking slug without speed uses catalog default; custom uses category default
    met_default, speed_default = resolve_exercise_met("walk_brisk", ExerciseCategory.WALK, None)
    assert (met_default, speed_default) == (4.3, 5.4)
    met_override, speed_override = resolve_exercise_met("walk_brisk", ExerciseCategory.WALK, 6.4)
    assert (met_override, speed_override) == (5.0, 6.4)
    met_custom, speed_custom = resolve_exercise_met("custom", ExerciseCategory.MICRO_BURST, None)
    assert met_custom == 4.5 and speed_custom is None
    assert get_catalog_item("unknown") is None
