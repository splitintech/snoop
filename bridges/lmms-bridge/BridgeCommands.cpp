// SPDX-License-Identifier: GPL-2.0-or-later
// Port of Jx9x Agent Bridge model and composition commands, Copyright (C) 2026 Jx9x.
// 2026-12-18: adapt the live-tool subset to LMMS 1.3, with project-scoped controls.
#include "BridgeCommands.h"
#include <QFile>
#include "CommandSchema.h"
#include "Engine.h"
#include "LiveSchema.h"
#include "AudioEngine.h"
#include "AutomationClip.h"
#include "DataFile.h"
#include "Controller.h"
#include "Effect.h"
#include "Instrument.h"
#include "InstrumentTrack.h"
#include "MidiClip.h"
#include "MidiPort.h"
#include "Mixer.h"
#include "PatternStore.h"
#include "PluginFactory.h"
#include "SampleTrack.h"
#include <QApplication>
#include <QCryptographicHash>
#include <QJsonDocument>
#include <QFileInfo>
#include <QRegularExpression>
#include <QSet>

namespace snoop {
using namespace lmms;
Commands::Commands(Song* current, QObject* parent) : QObject(parent), song(current) {
    reset();
    connect(song, &Song::projectLoaded, this, &Commands::reset);
    connect(song, &Song::projectFileNameChanged, this, &Commands::reset);
    connect(song, &TrackContainer::trackRemoved, this, &Commands::reset);
    connect(song, &TrackContainer::trackMoved, this, &Commands::reset);
    connect(Engine::patternStore(), &TrackContainer::trackRemoved, this, &Commands::reset);
    connect(Engine::patternStore(), &TrackContainer::trackMoved, this, &Commands::reset);
    // A new untitled project can replace another untitled project without a filename change.
    connect(song, &Model::dataChanged, this, [this] {
        if (song && song->tracks().empty()) reset();
    });
}
void Commands::reset() {
    token = QUuid::createUuid().toString();
    exposed.clear();
}

namespace {
using ModelList = QList<AutomatableModel*>;
struct Invalid { QString message; };
void require(bool valid, QString reason) {
    if (!valid) throw Invalid{reason};
}
template<class T> T* at(const std::vector<T*>& items, int index, const char* field) {
    require(index >= 0 && size_t(index) < items.size(), QString("Invalid ") + field);
    return items[index];
}
InstrumentTrack* instrument(Track* track) {
    require(track->type() == Track::Type::Instrument, "Expected an instrument track");
    return static_cast<InstrumentTrack*>(track);
}
MixerChannel* channel(int index) {
    require(index >= 0 && index < int(Engine::mixer()->numChannels()), "Invalid mixer channel");
    return Engine::mixer()->mixerChannel(index);
}
AutomatableModel* named(QObject* owner, const QString& name) {
    for (auto* obj : owner->children()) {
        auto* model = dynamic_cast<AutomatableModel*>(obj);
        if (model && model->displayName() == name) return model;
    }
    return nullptr;
}
AutomatableModel* control(Track* track, const QString& name) {
    if (track->type() == Track::Type::Instrument) {
        auto* it = instrument(track);
        if (name == "pitch") return it->pitchModel();
        return name == "volume" ? it->volumeModel() : it->panningModel();
    }
    if (track->type() != Track::Type::Sample || name == "pitch") return nullptr;
    return named(track, QCoreApplication::translate("lmms::SampleTrack", name == "volume" ? "Volume" : "Panning"));
}
EffectChain* chain(Track* track) {
    if (track->type() == Track::Type::Instrument) return instrument(track)->audioBusHandle()->effects();
    if (track->type() == Track::Type::Sample) return static_cast<SampleTrack*>(track)->audioBusHandle()->effects();
    return nullptr;
}

// QObject child order does not change when the user reorders effects.
// Use LMMS's serialized rack order and refuse indistinguishable targets.
Effect* effectAt(EffectChain* rack, int index) {
    require(rack && index >= 0, "Invalid effect target");
    QDomDocument doc;
    auto root = doc.createElement("fxchain");
    rack->saveSettings(doc, root);
    auto item = root.firstChildElement("effect");
    for (int i = 0; i < index && !item.isNull(); ++i) item = item.nextSiblingElement("effect");
    require(!item.isNull(), "Invalid effect_index");
    auto state = [](QDomElement element) {
        QString text;
        QTextStream stream(&text);
        element.save(stream, 0);
        return text;
    };
    Effect* found = nullptr;
    for (auto* obj : rack->children()) {
        auto* effect = dynamic_cast<Effect*>(obj);
        if (!effect || item.attribute("name") != effect->descriptor()->name) continue;
        auto parent = doc.createElement("candidate");
        auto candidate = effect->saveState(doc, parent);
        candidate.setAttribute("name", effect->descriptor()->name);
        candidate.appendChild(effect->key().saveXML(doc));
        if (state(item) != state(candidate)) continue;
        require(!found, "Ambiguous duplicate effects. Select distinct settings in LMMS first.");
        found = effect;
    }
    require(found, "Effect unavailable or changed. Inspect the rack in LMMS.");
    return found;
}
Json effectInfo(Effect* effect, int index) {
    return {{"index", index}, {"plugin", effect->descriptor()->name}, {"name", effect->displayName()},
        {"enabled", effect->isEnabled()}, {"wet", effect->wetLevel()}};
}
QJsonArray rackInfo(EffectChain* rack) {
    QJsonArray result;
    if (!rack || rack->children().isEmpty()) return result;
    QDomDocument doc;
    auto elem = doc.createElement("fxchain");
    rack->saveSettings(doc, elem);
    for (auto e = elem.firstChildElement("effect"); !e.isNull(); e = e.nextSiblingElement("effect"))
        result.append(Json{{"index", result.size()}, {"plugin", e.attribute("name")},
            {"enabled", e.attribute("on").toInt() != 0}, {"wet", e.attribute("wet").toDouble()}});
    return result;
}

Json clipInfo(Clip* clip, int index) {
    return {{"index", index}, {"clip_id", double(clip->id())}, {"name", clip->name()},
        {"start", int(clip->startPosition())}, {"length", int(clip->length())}, {"muted", clip->isMuted()}};
}
Json trackInfo(Track* track, int index, bool details = false) {
    static const QStringList types{"instrument","bb","sample","event","video","automation","hiddenAutomation"};
    Json result{{"index", index}, {"track_id", double(track->id())}, {"name", track->name()},
        {"type", types.value(int(track->type()), "unknown")}, {"solo", track->isSolo()}, {"muted", track->isMuted()}};
    if (track->type() == Track::Type::Instrument) {
        auto* it = instrument(track);
        if (it->instrument()) result["instrument"] = it->instrument()->descriptor()->name;
        result["instrument_name"] = it->instrumentName();
        QJsonArray inputs;
        if (auto* port = it->midiPort(); port && port->isReadable()) {
            const auto& ports = port->readablePorts();
            for (auto input = ports.cbegin(); input != ports.cend(); ++input)
                if (input.value()) inputs.append(input.key());
        }
        result["midi_inputs"] = inputs;
        result["midi_input_enabled"] = it->midiPort() && it->midiPort()->isInputEnabled();
        result["fx_channel"] = it->mixerChannelModel()->value();
    }
    for (auto key : {"volume","panning"}) {
        if (auto* m = control(track, key)) result[key] = m->value<float>();
    }
    if (details) {
        QJsonArray clips;
        for (auto* clip : track->getClips()) clips.append(clipInfo(clip, clips.size()));
        result["clips"] = clips;
        result["effects"] = rackInfo(chain(track));
    }
    return result;
}
QJsonArray notesInfo(MidiClip* clip) {
    QJsonArray notes;
    // In LMMS 1.3 note keys are MIDI numbers, including for native instruments.
    for (auto* n : clip->notes()) {
        notes.append(Json{{"index", notes.size()}, {"key", n->key()}, {"pos", int(n->pos())},
            {"length", int(n->length())}, {"volume", int(n->getVolume())}, {"panning", int(n->getPanning())},
            {"simple", n->type() == Note::Type::Regular && !n->hasDetuningInfo()}});
    }
    return notes;
}

Json parameter(AutomatableModel* m) {
    return {{"model_id", double(m->id())}, {"name", m->displayName()}, {"full_name", m->fullDisplayName()},
        {"value", m->value<float>()}, {"minimum", m->minValue<float>()}, {"maximum", m->maxValue<float>()},
        {"step", m->step<float>()}, {"logarithmic", m->isScaleLogarithmic()}, {"automated", m->isAutomated()},
        {"type", dynamic_cast<BoolModel*>(m) ? "boolean" : dynamic_cast<IntModel*>(m) ? "integer" : "number"},
        {"unit", "native"}, {"writable", true}};
}
void collect(QObject* owner, ModelList& models, bool recurse) {
    require(owner, "Missing parameter target");
    for (auto* child : owner->children()) {
        if (auto* m = dynamic_cast<AutomatableModel*>(child)) {
            if (m->id() && !m->displayName().isEmpty()) models.append(m);
        } else if (recurse) collect(child, models, true);
    }
}
float checked(AutomatableModel* m, QJsonValue value) {
    require(m, "Missing or expired model. Discover parameters again.");
    const bool boolean = dynamic_cast<BoolModel*>(m);
    require(value.isDouble() || (boolean && value.isBool()), "Wrong parameter type");
    const double v = value.isBool() ? double(value.toBool()) : value.toDouble();
    require(std::isfinite(v) && v >= m->minValue<float>() && v <= m->maxValue<float>(), "Value outside native range");
    require((!boolean && !dynamic_cast<IntModel*>(m)) || std::floor(v) == v, "Expected integral value");
    return float(v);
}

const QStringList curves{"discrete","linear","cubic"};
Json automationInfo(AutomationClip* clip, int index) {
    auto info = clipInfo(clip, index);
    info["progression"] = curves.value(int(clip->progressionType()));
    QJsonArray points, targets;
    const auto& map = clip->getTimeMap();
    for (auto it = map.cbegin(); it != map.cend(); ++it)
        points.append(Json{{"pos", it.key()}, {"value", it->getInValue()}, {"out_value", it->getOutValue()}});
    for (auto m : clip->objects()) if (m) targets.append(parameter(m));
    info["points"] = points;
    info["targets"] = targets;
    return info;
}
void checkPoints(const QJsonArray& points, int length, AutomatableModel* target) {
    require(target, "Automation has no live target");
    QSet<int> seen;
    for (const auto& p : points) {
        int tick = p["pos"].toInt();
        double value = p["value"].toDouble();
        require(tick <= length && !seen.contains(tick), "Duplicate or out-of-bounds automation position");
        require(value >= target->minValue<float>() && value <= target->maxValue<float>(), "Automation value out of range");
        seen.insert(tick);
    }
}
void setPoints(AutomationClip* clip, const Json& a) {
    if (a["mode"].toString("replace") == "replace") clip->clear();
    if (a.contains("progression"))
        clip->setProgressionType(AutomationClip::ProgressionType(curves.indexOf(a["progression"].toString())));
    for (const QJsonValue p : a["points"].toArray())
        clip->putValue(TimePos(p["pos"].toInt()), float(p["value"].toDouble()), false);
}

void checkInstrument(const QString& name) {
    static const QSet<QString> native{"tripleoscillator","audiofileprocessor","bitinvader","freeboy","papu",
        "kicker","lb302","malletsstk","patman","monstro","nes","opulenz","organic","sf2player","sfxr","sid","vibedstrings",
        "watsyn","zynaddsubfx","gigplayer","slicert","xpressive"};
    require(native.contains(name), "Choose a supported native instrument");
    for (auto* d : getPluginFactory()->descriptors(Plugin::Type::Instrument)) if (name == d->name) return;
    throw Invalid{"Instrument is not installed"};
}

void loadFile(InstrumentTrack* track, const Json& a) {
    const QFileInfo f(a["path"].toString());
    const QFileInfo workspace(qEnvironmentVariable("LMMS_WORKSPACE"));
    static const QRegularExpression allowed(R"(^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,99}\.(xpf|wav|ogg|flac|sf2|gig|xiz)\z)",
        QRegularExpression::CaseInsensitiveOption);
    require(a["preserve_name"].toBool() && workspace.isAbsolute() && workspace.isDir() && f.isAbsolute() && f.isFile() && !f.isSymLink()
        && f.canonicalPath() == workspace.canonicalFilePath() && allowed.match(f.fileName()).hasMatch(),
        "Expected a regular instrument file in LMMS_WORKSPACE");
    const auto oldName = track->name();
    const auto ext = f.suffix().toLower();
    if (ext == "xpf") {
        DataFile preset(f.canonicalFilePath());
        require(preset.type() == DataFile::Type::InstrumentTrackSettings && !preset.hasLocalPlugins(),
            "Invalid preset or unsafe local plugin");
        const auto instruments = preset.elementsByTagName("instrument");
        require(instruments.count() == 1, "Expected a single native instrument in the preset");
        checkInstrument(instruments.at(0).toElement().attribute("name"));
        auto lock = Engine::audioEngine()->requestChangesGuard();
        track->replaceInstrument(preset);
    } else {
        auto plugin = getPluginFactory()->pluginSupportingExtension(ext);
        require(!plugin.isNull(), "No native plugin supports this file type");
        checkInstrument(plugin.info.name());
        auto lock = Engine::audioEngine()->requestChangesGuard();
        auto* inst = track->instrument();
        if (!inst || !inst->descriptor()->supportsFileType(ext))
            inst = track->loadInstrument(plugin.info.name(), &plugin.key);
        require(inst, "Instrument load failed. Outcome uncertain, inspect the project.");
        inst->loadFile(f.canonicalFilePath());
    }
    track->setName(oldName);
}
} // namespace

Json Commands::run(const QString& cmd, const Json& a) try {
    static const auto schemas = liveSchemas();
    require(schemas.contains(cmd), "Unsupported bridge command");
    const auto error = CommandSchema::validate(a, schemas[cmd]);
    require(error.isEmpty(), error);
    // In 1.3.0-alpha.2 Song::stop() leaves the recording flag set even while stopped.
    require(song && !song->isLoadingProject() && !song->isExporting() && (song->isStopped() || !song->isRecording())
        && !QApplication::activeModalWidget(), "LMMS is busy. Finish loading, recording, exporting or closing the dialog.");
    require(!a.contains("project_token") || a["project_token"].toString() == token,
        "Stale project_token. Inspect the current project.");
    if (a.contains("name") && cmd != "add_automation") require(!a["name"].toString().isEmpty(), "Empty name");

    Json out{{"ok", true}};
    bool edit = false;
    auto* patterns = Engine::patternStore();
    auto* container = a["container"] == "bb" ? static_cast<TrackContainer*>(patterns) : song.data();
    auto trackAt = [container](int i) { return at(container->tracks(), i, "track_index"); };
    int ti = a["track_index"].toInt(-1);
    int ci = a["clip_index"].toInt(-1);
    const int target = a["target_index"].toInt(-1);
    const int ei = a["effect_index"].toInt(-1);
    auto effect = [&](QString owner) {
        return effectAt(owner == "mixer" ? &channel(target)->m_fxChain : chain(trackAt(target)), ei);
    };
    auto status = [&] {
        out["playing"] = song->isPlaying();
        out["paused"] = song->isPaused();
        out["cycle"] = song->getTimeline(Song::PlayMode::Song).loopEnabled();
        out["position"] = int(song->getPlayPos(Song::PlayMode::Song));
        out["tempo"] = int(song->getTempo());
        out["ticks_per_bar"] = song->ticksPerBar();
        out["track_count"] = int(song->tracks().size());
        out["bb_track_count"] = int(patterns->tracks().size());
        out["length_bars"] = int(song->length());
        out["master_volume"] = song->masterVolume();
        out["master_pitch"] = song->masterPitch();
        out["numerator"] = song->getTimeSigModel().getNumerator();
        out["denominator"] = song->getTimeSigModel().getDenominator();
    };

    if (cmd == "get_project_info" || cmd == "get_arrangement") {
        status();
        out["name"] = QFileInfo(song->projectFileName()).fileName();
        out["project_path"] = song->projectFileName().isEmpty() ? QString{} : QFileInfo(song->projectFileName()).canonicalFilePath();
        out["recording"] = !song->isStopped() && song->isRecording();
        out["audio_device"] = Engine::audioEngine()->audioDevName();
        out["midi_device"] = Engine::audioEngine()->midiClientName();
        out["studio_protocol"] = 2;
        out["tempo_controlled"] = song->tempoModel().isAutomatedOrControlled();
        out["qt_version"] = qVersion();
        if (cmd == "get_arrangement") {
            QJsonArray tracks, lanes, mixer;
            for (auto* track : song->tracks()) tracks.append(trackInfo(track, tracks.size(), true));
            for (auto* track : patterns->tracks()) lanes.append(trackInfo(track, lanes.size(), true));
            for (int i = 0; i < int(Engine::mixer()->numChannels()); ++i) {
                auto* ch = channel(i);
                mixer.append(Json{{"index", i}, {"name", ch->m_name}, {"effects", rackInfo(&ch->m_fxChain)}});
            }
            out["tracks"] = tracks;
            out["bb_tracks"] = lanes;
            bool mapped = !song->controllers().empty();
            for (auto* model : song->findChildren<AutomatableModel*>())
                if (model->controllerConnection()) mapped = true;
            for (auto* model : patterns->findChildren<AutomatableModel*>())
                if (model->controllerConnection()) mapped = true;
            out["controller_mapping_present"] = mapped;
            out["mixer"] = mixer;
        }
    } else if (cmd == "studio_open") {
        require(song->isStopped() && !song->isModified() && song->projectFileName().isEmpty(),
            "Open is limited to a clean untitled song");
        const auto name = a["file"].toString();
        const QFileInfo root(qEnvironmentVariable("LMMS_WORKSPACE"));
        require(root.isAbsolute() && root.isDir() && !root.isSymLink()
            && QRegularExpression("^studio-[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-f0-9]{12}\\.mmp$").match(name).hasMatch(),
            "Expected a new studio project in LMMS_WORKSPACE");
        const QFileInfo file(root.canonicalFilePath() + "/" + name);
        require(file.isFile() && !file.isSymLink() && file.canonicalPath() == root.canonicalFilePath()
            && file.size() > 0 && file.size() <= 32 * 1024 * 1024, "Invalid MMP target");
        QFile data(file.canonicalFilePath());
        require(data.open(QIODevice::ReadOnly) && QCryptographicHash::hash(data.readAll(),
            QCryptographicHash::Sha256).toHex() == a["sha256"].toString().toLatin1(), "MMP changed since review");
        data.close();
        song->loadProject(file.canonicalFilePath());
        require(QFileInfo(song->projectFileName()).canonicalFilePath() == file.canonicalFilePath(),
            "Inspect LMMS before retrying");
        out["name"] = name;
    } else if (cmd == "studio_tempo") {
        require(song->isStopped() && !song->tempoModel().isAutomatedOrControlled(), "Stop and check tempo automation first");
        require(int(song->getTempo()) == a["expected"].toInt(), "Tempo changed since review");
        song->tempoModel().setValue(a["tempo"].toInt());
        out["tempo"] = int(song->getTempo());
        edit = true;
    } else if (cmd == "transport") {
        auto action = a["action"].toString();
        require((action == "seek") == a.contains("position"), "Only seek requires a position");
        if (action == "stop") song->stop();
        else if (action == "seek") {
            auto lock = Engine::audioEngine()->requestChangesGuard();
            song->setPlayPos(a["position"].toInt(), Song::PlayMode::Song);
        }
        else if (action == "pause") {
            if (song->isPlaying()) song->togglePause();
        } else if (song->playMode() != Song::PlayMode::Song || song->isStopped()) song->playSong();
        else if (song->isPaused()) song->togglePause();
        status();
    } else if (cmd == "create_track") {
        const auto type = a["type"].toString();
        const auto plugin = a["instrument"].toString("tripleoscillator");
        if (type == "instrument") checkInstrument(plugin);
        else require(container == song && !a.contains("instrument") && !a.contains("volume"),
            "Only instruments accept instrument, volume or the bb container");
        const auto kind = type == "instrument" ? Track::Type::Instrument : type == "bb" ? Track::Type::Pattern
            : type == "automation" ? Track::Type::Automation : Track::Type::Sample;
        auto lock = Engine::audioEngine()->requestChangesGuard();
        auto* track = Track::create(kind, container);
        require(track, "Cannot create track");
        if (kind == Track::Type::Instrument) {
            auto* it = instrument(track);
            require(it->loadInstrument(plugin), "Instrument load failed. Outcome uncertain, inspect the new track.");
            if (a.contains("volume")) it->volumeModel()->setValue(a["volume"].toDouble());
        }
        if (a.contains("name")) track->setName(a["name"].toString());
        ti = int(std::find(container->tracks().begin(), container->tracks().end(), track) - container->tracks().begin());
        out["track_index"] = ti;
        out["container"] = a["container"].toString("song");
        out["track"] = trackInfo(track, ti);
        edit = true;
    } else if (cmd == "update_track") {
        auto* track = trackAt(ti);
        require(a.size() > 2, "Provide at least one track property");
        QList<QPair<AutomatableModel*, float>> updates;
        for (auto key : {"volume", "panning"}) if (a.contains(key)) {
            auto* m = control(track, key);
            updates.append({m, checked(m, a[key])});
        }
        if (a.contains("fx_channel")) {
            auto* m = instrument(track)->mixerChannelModel();
            channel(a["fx_channel"].toInt());
            updates.append({m, float(a["fx_channel"].toInt())});
        }
        auto lock = Engine::audioEngine()->requestChangesGuard();
        for (const auto& update : updates) update.first->setValue(update.second);
        if (a.contains("name")) track->setName(a["name"].toString());
        if (a.contains("muted")) track->setMuted(a["muted"].toBool());
        if (a.contains("solo")) track->setSolo(a["solo"].toBool());
        out["track"] = trackInfo(track, ti);
        edit = true;
    } else if (cmd == "load_instrument_file") {
        auto* it = instrument(trackAt(ti));
        loadFile(it, a);
        exposed.clear();
        out["track"] = trackInfo(it, ti);
        out["load_requested"] = true; // Instrument::loadFile is void. It cannot confirm decoding.
        edit = true;
    } else if (cmd == "update_clip") {
        auto* clip = at(trackAt(ti)->getClips(), ci, "clip_index");
        require(a.size() > 3, "Provide at least one clip property");
        const int pos = a["new_pos_ticks"].toInt(int(clip->startPosition()));
        const int len = a["length_ticks"].toInt(int(clip->length()));
        require(qint64(pos) + len <= MaxTicks, "Clip exceeds song length limit");
        auto lock = Engine::audioEngine()->requestChangesGuard();
        if (a.contains("new_pos_ticks")) clip->movePosition(TimePos(pos));
        if (a.contains("length_ticks")) { clip->setAutoResize(false); clip->changeLength(TimePos(len)); }
        if (a.contains("name")) clip->setName(a["name"].toString());
        out["clip"] = clipInfo(clip, ci);
        edit = true;
    } else if (cmd == "get_notes" || cmd == "replace_notes") {
        int pi = a["pattern_index"].toInt();
        auto* clip = dynamic_cast<MidiClip*>(at(instrument(trackAt(ti))->getClips(), pi, "pattern_index"));
        require(clip, "Expected a MIDI clip");
        auto fingerprint = [&] {
            const Json data{{"track", double(trackAt(ti)->id())}, {"clip", clipInfo(clip, pi)}, {"notes", notesInfo(clip)}};
            return QString::fromLatin1(QCryptographicHash::hash(QJsonDocument(data).toJson(QJsonDocument::Compact),
                QCryptographicHash::Sha256).toHex());
        };
        if (cmd == "replace_notes") {
            require(!a.contains("expected_clip") || a["expected_clip"].toString() == fingerprint(),
                "Stale clip. Review the notes again.");
            if (a.contains("expected_clip")) {
                for (auto* existing : clip->notes())
                    require(existing->type() == Note::Type::Regular && !existing->hasDetuningInfo() &&
                        existing->getPanning() == 0, "Keep native note expression. Use a reviewed transfer.");
            }
            const auto notes = a["notes"].toArray();
            for (const auto& n : notes)
                require(qint64(clip->startPosition()) + n["pos"].toInt() + n["length"].toInt() <= MaxTicks,
                    "Note exceeds song length limit");
            auto lock = Engine::audioEngine()->requestChangesGuard();
            clip->clearNotes();
            for (const auto& n : notes) {
                clip->addNote(Note(TimePos(n["length"].toInt()), TimePos(n["pos"].toInt()),
                    n["key"].toInt(), n["volume"].toInt(DefaultVolume)), false);
            }
            edit = true;
        }
        out["pattern_index"] = pi;
        out["notes"] = notesInfo(clip);
        out["clip_hash"] = fingerprint();
    } else if (cmd == "update_effect") {
        require(a.contains("wet") || a.contains("enabled"), "Provide wet or enabled");
        auto* fx = effect(a["target_type"].toString());
        auto* wet = named(fx, Effect::tr("Wet/Dry mix"));
        auto* enabled = named(fx, Effect::tr("Effect enabled"));
        require(wet && enabled, "Effect controls unavailable");
        auto lock = Engine::audioEngine()->requestChangesGuard();
        if (a.contains("wet")) wet->setValue(a["wet"].toDouble());
        if (a.contains("enabled")) enabled->setValue(a["enabled"].toBool());
        out["effect"] = effectInfo(fx, ei);
        edit = true;
    } else if (cmd == "get_parameters") {
        const auto type = a["target_type"].toString();
        require((target >= 0) == (type != "song") && (ei >= 0) == (type == "effect")
            && a.contains("effect_target_type") == (type == "effect")
            && (!a.contains("container") || type == "track" || type == "instrument" || a["effect_target_type"] == "track"),
            "Invalid parameter selector");
        ModelList models;
        if (type == "song") collect(song, models, false);
        if (type == "track") collect(trackAt(target), models, false);
        if (type == "instrument") collect(instrument(trackAt(target))->instrument(), models, true);
        if (type == "mixer") {
            auto* ch = channel(target);
            models << &ch->m_volumeModel << &ch->m_muteModel << &ch->m_soloModel;
        }
        if (type == "effect") collect(effect(a["effect_target_type"].toString()), models, true);
        QJsonArray params;
        for (auto* m : models) {
            exposed.insert(m->id(), m);
            params.append(parameter(m));
        }
        out["parameters"] = params;
    } else if (cmd == "set_parameters") {
        QList<QPair<QPointer<AutomatableModel>, float>> batch;
        QSet<quint32> seen;
        for (const QJsonValue item : a["values"].toArray()) {
            const auto id = quint32(item["model_id"].toDouble());
            auto m = exposed.value(id);
            require(!seen.contains(id) && m && m->id() == id, "Duplicate or undiscovered model_id");
            seen.insert(id);
            batch.append({m, checked(m, item["value"])});
        }
        QJsonArray result;
        auto lock = Engine::audioEngine()->requestChangesGuard();
        for (auto [model, value] : batch) {
            require(model, "Model disappeared. Outcome uncertain, inspect the project.");
            model->setValue(value);
            require(model, "Model changed. Outcome uncertain, inspect the project.");
            result.append(parameter(model));
        }
        out["parameters"] = result;
        edit = true;
    } else if (cmd == "add_automation") {
        auto* track = trackAt(ti);
        require(track->type() == Track::Type::Automation, "Expected an automation track");
        auto* m = control(trackAt(a["target_track_index"].toInt()), a["target_parameter"].toString());
        int length = a["length_ticks"].toInt(), start = a["pos_ticks"].toInt();
        require(start + length <= MaxTicks, "Automation exceeds song length limit");
        checkPoints(a["points"].toArray(), length, m);
        auto lock = Engine::audioEngine()->requestChangesGuard();
        auto* clip = dynamic_cast<AutomationClip*>(track->createClip(TimePos(start)));
        require(clip && clip->addObject(m), "Link failed. Outcome uncertain, inspect the automation track.");
        if (a.contains("name")) clip->setName(a["name"].toString());
        clip->setAutoResize(false);
        setPoints(clip, a);
        clip->changeLength(TimePos(length));
        ci = track->getClipNum(clip);
        out["clip_index"] = ci;
        out["automation"] = automationInfo(clip, ci);
        edit = true;
    } else if (cmd == "get_automation" || cmd == "set_automation_points") {
        auto* clip = dynamic_cast<AutomationClip*>(at(trackAt(ti)->getClips(), ci, "clip_index"));
        require(clip, "Expected an automation clip");
        if (cmd == "set_automation_points") {
            require(!clip->objects().empty(), "Automation has no linked controls");
            for (auto m : clip->objects()) checkPoints(a["points"].toArray(), int(clip->length()), m);
            auto lock = Engine::audioEngine()->requestChangesGuard();
            setPoints(clip, a);
            edit = true;
        }
        out["automation"] = automationInfo(clip, ci);
    } else throw Invalid{"Command unavailable"};

    if (edit) {
        song->updateLength();
        song->setModified();
    }
    out["modified"] = song->isModified();
    out["project_token"] = token;
    return out;
} catch (const Invalid& invalid) {
    return {{"ok", false}, {"error", invalid.message}};
}
} // namespace snoop

// The macOS app hides Timeline's moc symbols. Song::setPlayPos is inline
// and emits these two signals. Dispatch both through the host Qt metaobject
// without exporting replacement symbols or modifying the application.
void lmms::Timeline::positionJumped() {
    QMetaObject::invokeMethod(this, "positionJumped", Qt::DirectConnection);
}
void lmms::Timeline::positionChanged() {
    QMetaObject::invokeMethod(this, "positionChanged", Qt::DirectConnection);
}
