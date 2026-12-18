// SPDX-License-Identifier: GPL-2.0-or-later
// Agent Bridge, Copyright (C) 2026 Jx9x. Adapted 2026-12-18 for LMMS 1.3 and Qt 5.
#include "BridgeCommands.h"
#include "Engine.h"
#include "ToolPlugin.h"
#include "ToolPluginView.h"
#include "embed.h"
#include <QApplication>
#include <QLabel>
#include <QVBoxLayout>

namespace lmms {
extern "C" {
__attribute__((visibility("default"))) Plugin::Descriptor snoopbridge_plugin_descriptor = {
    "snoopbridge", "Snoop LMMS Bridge", "Local live session control", "Jx9x and Snoop contributors",
    0x0100, Plugin::Type::Tool, new PixmapLoader("lmms-plugin-logo"), nullptr, nullptr
};
}

class AgentBridge final : public ToolPlugin {
public:
    AgentBridge() : ToolPlugin(&snoopbridge_plugin_descriptor, nullptr) {}
    QString nodeName() const override { return "snoopbridge"; }
    void saveSettings(QDomDocument&, QDomElement&) override {}
    void loadSettings(const QDomElement&) override {}
    gui::PluginView* instantiateView(QWidget*) override {
        auto* view = new gui::ToolPluginView(this);
        auto* commands = new snoop::Commands(Engine::getSong(), view);
        auto* server = new snoop::PipeServer(view, [commands](auto& cmd, auto& args) {
            return commands->run(cmd, args);
        });
        const auto status = server->start(qEnvironmentVariable("SNOOP_LMMS_BRIDGE_SOCKET"));
        auto* label = new QLabel(view);
        label->setTextFormat(Qt::PlainText);
        label->setText(status);
        (new QVBoxLayout(view))->addWidget(label);
        view->setWindowTitle("Snoop LMMS Bridge");
        view->adjustSize();
        QObject::connect(qApp, &QCoreApplication::aboutToQuit, server, &QLocalServer::close);
        return view;
    }
};

extern "C" __attribute__((visibility("default"))) Plugin* lmms_plugin_main(Model*, void*) {
    return new AgentBridge;
}
} // namespace lmms
