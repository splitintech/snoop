// SPDX-License-Identifier: GPL-2.0-or-later
// Port of Jx9x Agent Bridge PipeServer.cpp, Copyright (C) 2026 Jx9x.
// 2026-12-18: replace Windows pipe thread with GUI event-loop Unix sockets.
#include "PipeServer.h"
#include <QFileInfo>
#include <QJsonDocument>
#include <QLocalSocket>
#include <QPointer>
#include <QScopedValueRollback>
#include <QTimer>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

namespace snoop {
constexpr int MaxLine = 65536, MaxReply = 16 * 1024 * 1024;
PipeServer::PipeServer(QObject* parent, Handler dispatch)
    : QLocalServer(parent), handler(std::move(dispatch)) {
    setMaxPendingConnections(8);
    connect(this, &QLocalServer::newConnection, this, &PipeServer::acceptClient);
}

QString PipeServer::start(const QString& path) {
    if (path.isEmpty()) return "Disabled. Set SNOOP_LMMS_BRIDGE_SOCKET and restart LMMS.";
    const auto bytes = QFile::encodeName(path);
    const QFileInfo file(path);
    const auto dir = QFile::encodeName(file.absolutePath());
    struct stat st{};
    if (!file.isAbsolute() || file.absoluteFilePath() != path || bytes.size() >= int(sizeof(sockaddr_un::sun_path))
        || lstat(dir.constData(), &st) || !S_ISDIR(st.st_mode) || st.st_uid != geteuid() || (st.st_mode & 077))
        return "Use a short absolute socket path in your own mode 0700 directory.";
    // Do not remove or replace an existing endpoint, including stale sockets.
    if (lstat(bytes.constData(), &st) == 0 || errno != ENOENT) return "Socket path already in use.";
    if (!listen(path)) return errorString();
    if (chmod(bytes.constData(), 0600) != 0) {
        close();
        return "Cannot restrict socket access.";
    }
    return "Listening on " + path;
}

void PipeServer::acceptClient() {
    auto* client = nextPendingConnection();
    if (!client) return;
    uid_t uid;
    gid_t gid;
    if (clients >= 8 || getpeereid(int(client->socketDescriptor()), &uid, &gid) || uid != geteuid()) {
        client->abort();
        client->deleteLater();
        return;
    }
    ++clients;
    client->setReadBufferSize(MaxLine + 1);
    connect(client, &QLocalSocket::disconnected, client, &QObject::deleteLater);
    connect(client, &QObject::destroyed, this, [this] { --clients; });
    QTimer::singleShot(5000, client, [client] { client->abort(); client->deleteLater(); });
    connect(client, &QLocalSocket::readyRead, this, [this, client] { process(client); });
    process(client);
}

void PipeServer::process(QLocalSocket* client) {
    if (client->property("handled").toBool()) return;
    if (!client->canReadLine() && client->bytesAvailable() < MaxLine) return;
    client->setProperty("handled", true);
    const auto line = client->readAll();
    auto error = [](QString message) { return Json{{"ok", false}, {"error", message}}; };
    Json reply;
    QPointer<QLocalSocket> alive(client);
    if (busy) reply = error("Another bridge command is active");
    else if (line.size() > MaxLine || line.indexOf('\n') != line.size() - 1)
        reply = error("Expected a single JSON line of at most 65536 bytes");
    else {
        const auto request = QJsonDocument::fromJson(line).object();
        if (request.size() != 2 || !request["cmd"].isString() || !request["args"].isObject())
            reply = error("Expected cmd and args");
        else {
            // A command may enter a nested Qt event loop. Never re-enter the model.
            QScopedValueRollback<bool> lock(busy, true);
            try {
                reply = handler(request["cmd"].toString(), request["args"].toObject());
            } catch (...) {
                reply = error("Bridge exception. Outcome uncertain, inspect the project.");
            }
        }
    }
    if (!alive) return;
    auto bytes = QJsonDocument(reply).toJson(QJsonDocument::Compact);
    if (bytes.size() >= MaxReply)
        bytes = R"({"ok":false,"error":"Reply too large. Outcome uncertain, inspect the project."})";
    client->write(bytes + '\n');
    client->disconnectFromServer();
}
} // namespace snoop
