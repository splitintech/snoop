// SPDX-License-Identifier: GPL-2.0-or-later
// Adapted 2026-12-18 from CompositionTools.cpp, Copyright (C) 2026 Jx9x.
#pragma once
#include "CommandSchema.h"
#include <QHash>

namespace snoop {
// Also bound sums of position and length well inside LMMS's signed tick range.
constexpr int MaxTicks = lmms::MaxSongLength;
inline QHash<QString, QJsonObject> liveSchemas() {
    using namespace CommandSchema;
    const auto index = number(0, 2147483647, true), pos = number(0, MaxTicks, true);
    const auto length = number(1, MaxTicks, true), volume = number(0, 200);
    const auto name = text({}, 256), container = text({"song", "bb"});
    const auto effectTarget = text({"track", "mixer"});
    const auto points = array(object({{"pos", pos}, {"value", number(-1e9, 1e9)}}, {"pos", "value"}), 512, 1);
    const auto progression = text({"discrete", "linear", "cubic"});
    const auto notes = array(object({{"pos", pos}, {"length", length}, {"key", number(12, 119, true)},
        {"volume", number(0, 200, true)}}, {"pos", "length", "key"}));
    const auto values = array(object({{"model_id", number(1, 4294967295., true)}, {"value", QJsonObject{}}},
        {"model_id", "value"}), 512, 1); // Numeric/boolean type depends on the discovered model.
    QHash<QString, QJsonObject> schemas;
    schemas["get_project_info"] = schemas["get_arrangement"] = object();
    schemas["get_notes"] = object({{"track_index", index}, {"pattern_index", index}}, {"track_index", "pattern_index"});
    schemas["studio_open"] = object({{"project_token", text({}, 64)}, {"file", text({}, 64)},
        {"sha256", text({}, 64)}}, {"project_token", "file", "sha256"});
    schemas["studio_tempo"] = object({{"project_token", text({}, 64)}, {"expected", number(1, 999, true)},
        {"tempo", number(45, 240, true)}}, {"project_token", "expected", "tempo"});
    schemas["transport"] = object({{"action", text({"play","pause","stop","seek"})}, {"position", pos}, {"project_token", text({}, 64)}}, {"action"});
    auto add = [&](QString cmd, QJsonObject props, QStringList required, bool track = false, bool clip = false) {
        props["project_token"] = text({}, 64);
        required << "project_token";
        if (track || clip) { props["track_index"] = index; required << "track_index"; }
        if (clip) { props["clip_index"] = index; required << "clip_index"; }
        schemas[cmd] = object(props, required);
    };
    add("create_track", {{"type", text({"instrument","sample","automation","bb"})}, {"name", name},
        {"container", container}, {"instrument", text({}, 120)}, {"volume", volume}}, {"type"});
    add("update_track", {{"name", name}, {"volume", volume}, {"panning", number(-100, 100)},
        {"muted", boolean()}, {"solo", boolean()}, {"fx_channel", index}}, {}, true);
    add("update_clip", {{"name", name}, {"new_pos_ticks", pos}, {"length_ticks", length}}, {}, true, true);
    add("replace_notes", {{"pattern_index", index}, {"notes", notes}, {"expected_clip", text({}, 64)}}, {"pattern_index", "notes"}, true);
    add("update_effect", {{"target_type", effectTarget}, {"target_index", index}, {"effect_index", index},
        {"enabled", boolean()}, {"wet", number(-1, 1)}}, {"target_type", "target_index", "effect_index"});
    add("get_parameters", {{"target_type", text({"song","track","instrument","mixer","effect"})},
        {"target_index", index}, {"container", container}, {"effect_index", index},
        {"effect_target_type", effectTarget}}, {"target_type"});
    add("set_parameters", {{"values", values}}, {"values"});
    add("load_instrument_file", {{"path", text({}, 4096)}, {"container", container},
        {"preserve_name", boolean()}}, {"path","preserve_name"}, true);
    add("add_automation", {{"name", name}, {"pos_ticks", pos}, {"length_ticks", length}, {"points", points},
        {"target_track_index", index}, {"target_parameter", text({"volume","panning","pitch"})},
        {"progression", progression}}, {"pos_ticks","length_ticks","points","target_track_index","target_parameter"}, true);
    add("get_automation", {}, {}, true, true);
    add("set_automation_points", {{"points", points}, {"mode", text({"replace","upsert"})},
        {"progression", progression}}, {"points"}, true, true);
    return schemas;
}
}
