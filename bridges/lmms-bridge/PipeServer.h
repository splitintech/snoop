// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include <QLocalServer>
#include <QJsonObject>
#include <functional>

namespace snoop {
using Json = QJsonObject;
using Handler = std::function<Json(const QString&, const Json&)>;

class PipeServer final : public QLocalServer {
public:
    PipeServer(QObject* parent, Handler dispatch);
    QString start(const QString& path);
private:
    void acceptClient();
    void process(QLocalSocket* client);
    Handler handler;
    int clients = 0;
    bool busy = false;
};
} // namespace snoop
