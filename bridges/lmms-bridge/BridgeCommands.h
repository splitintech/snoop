// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "PipeServer.h"
#include "Song.h"
#include <QUuid>
#include <QPointer>

namespace snoop {
class Commands : public QObject {
public:
    Commands(lmms::Song* song, QObject* parent);
    Json run(const QString& command, const Json& args);
private:
    void reset();
    QPointer<lmms::Song> song;
    QString token;
    QHash<quint32, QPointer<lmms::AutomatableModel>> exposed;
};
}
