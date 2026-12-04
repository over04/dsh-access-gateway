# 开发流程

## 开始前

运行 `dsh-plugin-tools --version`。缺少工具时，先询问用户是否允许全局安装。获准后由助手按[安装说明](https://github.com/over04/dsh-plugin-tools#安装)安装，再开始开发；未获准则暂停开发。

按任务查阅[公共开发规范](https://github.com/over04/dsh-plugin-tools/blob/main/docs/plugin-development.md)和[插件开发笔记](development.md)。

## 提交

先提交改动。提交号就是测试和兼容性记录的标识。

## 推送

用户要求推送时：

1. 对要推送的提交运行 `dsh-plugin-tools compat run`，测最低和最高 DSH 版本。
2. 通过后把结果写进 `docs/compatibility.md`，插件源码填该提交的短哈希。
3. 记录作为单独提交。
4. 推送。

测试失败就停下修，不推送。
